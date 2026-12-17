#!/usr/bin/env bash
set -euo pipefail
umask 077
tools="$ANDROID_HOME/build-tools/35.0.0"
[[ -x "$tools/apksigner" ]] || { echo "Require Android Build Tools 35.0.0"; exit 1; }
trap 'echo "TV verification failed at line $LINENO" >&2' ERR
apk=android-tv/app/build/outputs/apk/release/app-release-unsigned.apk
tmp=$(mktemp -d)
trap 'rm -f "$tmp/key" "$tmp/aligned.apk" "$tmp/signed.apk" "$tmp/signed.apk.idsig"' EXIT
case "$1" in
  verify)
    export TV_STORE_PASSWORD="$(openssl rand -hex 24)"
    export TV_KEY_PASSWORD="$TV_STORE_PASSWORD" TV_KEY_ALIAS=disposable
    keytool -genkeypair -alias disposable -dname CN=CI -keyalg RSA -validity 2 -keystore "$tmp/key" -storepass:env TV_STORE_PASSWORD
    keytool -exportcert -keystore "$tmp/key" -alias disposable -storepass:env TV_STORE_PASSWORD -file "$tmp/ci.der"
    TV_CERT_SHA256=$(sha256sum "$tmp/ci.der" | awk '{print $1}')
    ;;
  publish)
    test "$GITHUB_REF" = refs/heads/main
    printf %s "${TV_KEYSTORE_B64:?}" | base64 -d > "$tmp/key"
    ;;
  *) exit 2 ;;
esac
"$tools/zipalign" -P 16 -f 4 "$apk" "$tmp/aligned.apk"
"$tools/apksigner" sign --ks "$tmp/key" --ks-key-alias "$TV_KEY_ALIAS" --ks-pass env:TV_STORE_PASSWORD --key-pass env:TV_KEY_PASSWORD --out "$tmp/signed.apk" "$tmp/aligned.apk"
"$tools/apksigner" verify --verbose --print-certs "$tmp/signed.apk" > "$tmp/verification"
actual=$(awk '/^Signer #1 certificate SHA-256 digest:/ {print $NF}' "$tmp/verification")
[[ "$actual" =~ ^[a-f0-9]{64}$ && "$actual" == "${TV_CERT_SHA256:?}" ]] || { echo "Signer fingerprint mismatch"; exit 1; }
echo "APK signature and expected certificate verified"
"$tools/aapt" dump badging "$tmp/signed.apk" > "$tmp/manifest"
meta=$(grep '^package:' "$tmp/manifest")
echo "$meta"
[[ "$meta" == "package: name='com.mediacenter.tv' "* ]]
code=$(cut -d "'" -f4 <<< "$meta")
name=$(cut -d "'" -f6 <<< "$meta")
[[ "$code" =~ ^[1-9][0-9]*$ && "$name" =~ ^[0-9]+[.][0-9]+[.][0-9]+$ ]]
(( code > 1 ))
echo "Verified com.mediacenter.tv $name versionCode=$code"
if [[ $1 == publish ]]; then
  gh api --paginate "repos/$GITHUB_REPOSITORY/releases" --jq '.[] | select(.draft == false) | .body' > "$tmp/history"
  previous=$(sed -nE 's/.*versionCode[=: ]+([0-9]+).*/\1/p' "$tmp/history" | sort -n | tail -1)
  (( code > ${previous:-1} ))
  asset="MediaCenter-TV-$name.apk"
  cp "$tmp/signed.apk" "$tmp/$asset"
  tag="tv-v$name"
  gh release create "$tag" "$tmp/$asset" --draft --target "$GITHUB_SHA" --title "MediaCenter TV $name" --notes "versionCode=$code" --generate-notes
  gh release download "$tag" -p "$asset" -D "$tmp/check"
  cmp "$tmp/$asset" "$tmp/check/$asset"
  gh release edit "$tag" --draft=false
fi
