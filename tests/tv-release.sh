#!/usr/bin/env bash
set -euo pipefail
umask 077
tools=$(find "$ANDROID_HOME/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)
apk=android-tv/app/build/outputs/apk/release/app-release-unsigned.apk
tmp=$(mktemp -d)
trap 'rm -f "$tmp/key" "$tmp/aligned.apk" "$tmp/signed.apk" "$tmp/signed.apk.idsig"' EXIT
case "$1" in
  verify)
    export TV_STORE_PASSWORD="$(openssl rand -hex 24)"
    export TV_KEY_PASSWORD="$TV_STORE_PASSWORD" TV_KEY_ALIAS=disposable
    keytool -genkeypair -alias disposable -dname CN=CI -keyalg RSA -validity 2 -keystore "$tmp/key" -storepass:env TV_STORE_PASSWORD
    TV_CERT_SHA256=$(keytool -exportcert -keystore "$tmp/key" -alias disposable -storepass:env TV_STORE_PASSWORD | sha256sum | cut -d' ' -f1)
    ;;
  publish)
    test "$GITHUB_REF" = refs/heads/main
    printf %s "${TV_KEYSTORE_B64:?}" | base64 -d > "$tmp/key"
    ;;
  *) exit 2 ;;
esac
"$tools/zipalign" -P 16 -f 4 "$apk" "$tmp/aligned.apk"
"$tools/apksigner" sign --ks "$tmp/key" --ks-key-alias "$TV_KEY_ALIAS" --ks-pass env:TV_STORE_PASSWORD --key-pass env:TV_KEY_PASSWORD --out "$tmp/signed.apk" "$tmp/aligned.apk"
actual=$("$tools/apksigner" verify --verbose --print-certs "$tmp/signed.apk" | awk '/Signer #1 certificate SHA-256 digest:/ {print $NF}')
test -n "$actual" && test "$actual" = "${TV_CERT_SHA256:?}" || exit 1
meta=$("$tools/aapt" dump badging "$tmp/signed.apk" | sed -n '1p')
[[ "$meta" == "package: name='com.mediacenter.tv' "* ]]
code=$(sed -n "s/.*versionCode='\([0-9]*\)'.*/\1/p" <<< "$meta")
name=$(sed -n "s/.*versionName='\([^']*\)'.*/\1/p" <<< "$meta")
[[ "$code" =~ ^[1-9][0-9]*$ && "$name" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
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
