#!/bin/sh

# Signs JellyfinScript.js and updates the embedded signature / public key
# constants in config-generator.html (the generated configs carry them, so
# Grayjay can verify the script).
#
# Usage:
#   export SIGNING_PRIVATE_KEY="$(base64 -w 0 ./Signatures/private-key.pem)"
#   sh ./sign-script.sh

JS_FILE_PATH=${1:-./JellyfinScript.js}
PAGE_FILE_PATH=${2:-./config-generator.html}

# Decode and save the private key to a temporary file
echo "$SIGNING_PRIVATE_KEY" | base64 -d > tmp_private_key.pem

# Validate private key
if ! openssl rsa -check -noout -in tmp_private_key.pem > /dev/null 2>&1; then
  echo "Invalid private key."
  rm tmp_private_key.pem
  exit 1
fi

# Generate signature for the provided JS file
SIGNATURE=$(cat $JS_FILE_PATH | openssl dgst -sha512 -sign tmp_private_key.pem | base64 -w 0)

# Extract public key from the temporary private key file
PUBLIC_KEY=$(openssl rsa -pubout -outform DER -in tmp_private_key.pem 2>/dev/null | openssl pkey -pubin -inform DER -outform PEM | tail -n +2 | head -n -1 | tr -d '\n')

# Remove temporary key files
rm tmp_private_key.pem

# Update the SCRIPT_SIGNATURE / SCRIPT_PUBLIC_KEY constants in the generator page
python3 - "$PAGE_FILE_PATH" "$SIGNATURE" "$PUBLIC_KEY" <<'PYEOF'
import sys, re
path, signature, public_key = sys.argv[1], sys.argv[2], sys.argv[3]
src = open(path).read()
if "const SCRIPT_SIGNATURE" not in src:
    src = src.replace("const SCRIPT_URL =", 'const SCRIPT_SIGNATURE = "";\nconst SCRIPT_PUBLIC_KEY = "";\nconst SCRIPT_URL =')
src = re.sub(r'(?<=const SCRIPT_SIGNATURE = ")[^"]*', signature, src, count=1)
src = re.sub(r'(?<=const SCRIPT_PUBLIC_KEY = ")[^"]*', public_key, src, count=1)
# and add the fields back into the generated config if missing
if "scriptSignature: SCRIPT_SIGNATURE" not in src:
    src = src.replace("    scriptUrl: SCRIPT_URL,\n", "    scriptUrl: SCRIPT_URL,\n    scriptSignature: SCRIPT_SIGNATURE,\n    scriptPublicKey: SCRIPT_PUBLIC_KEY,\n")
open(path, 'w').write(src)
print("updated SCRIPT_SIGNATURE and SCRIPT_PUBLIC_KEY in %s" % path)
PYEOF

echo "SIGNATURE: ${SIGNATURE:0:40}..."
echo "PUBLIC_KEY: ${PUBLIC_KEY:0:40}..."
