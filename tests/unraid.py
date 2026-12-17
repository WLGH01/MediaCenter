"""Validate the published Unraid interface without contacting a NAS."""
from xml.etree import ElementTree

root = ElementTree.parse("mediacenter.xml").getroot()
assert root.tag == "Container" and root.get("version") == "2"
for key, expected in {
    "Repository": "ghcr.io/wlgh01/mediacenter:latest",
    "Network": "bridge", "Privileged": "false",
    "WebUI": "http://[IP]:[PORT_3000]/",
}.items():
    assert root.findtext(key) == expected, key
entries = {x.get("Target"): x for x in root.findall("Config")}
assert entries["3000"].get("Mode") == "tcp" and entries["3000"].get("Default") == "3000"
paths = {
    "/media": "/mnt/user/resource/MediaCenter",
    "/app/uploads": "/mnt/user/appdata/mediacenter/uploads",
    "/var/lib/postgresql/data": "/mnt/user/appdata/mediacenter/postgres",
}
for target, host in paths.items():
    row = entries[target]
    assert row.get("Type") == "Path" and row.get("Mode") == "rw"
    assert row.get("Default") == row.text == host
variables = set("JWT_SECRET ADMIN_USERNAME ADMIN_PASSWORD UPLOAD_DIR PORT POSTGRES_USER POSTGRES_PASSWORD POSTGRES_DB".split())
assert all(entries[key].get("Type") == "Variable" for key in variables)
assert not {key for key, row in entries.items() if row.get("Required") == "true"} - variables - set(paths) - {"3000"}
print("Unraid v2 interface verified")
