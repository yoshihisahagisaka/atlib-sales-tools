#!/usr/bin/env bash
set -euo pipefail

IMAGE="${1:?fixed image URI with digest is required}"

docker run --rm --network none --read-only \
  --tmpfs /tmp:rw,noexec,nosuid,size=256m \
  --entrypoint /bin/bash "$IMAGE" -lc '
set -euo pipefail
echo IDENTITY
id
echo PACKAGES
dpkg-query -W -f="\${binary:Package}\t\${source:Package}\t\${Version}\n" \
  | grep -E "^(expat|libexpat|pango|libpango|xvfb|xserver-common|xserver-xorg|libfontenc|cups|acl|attr|perl)" \
  | sort
CHROME=$(find /ms-playwright -type f \( -name chrome -o -name headless_shell -o -name chrome-headless-shell \) -perm /111 | head -n1)
test -n "$CHROME"
echo "CHROME=$CHROME"
find /ms-playwright -name chrome_sandbox -exec stat -c "SANDBOX_HELPER=%A %a %U:%G %n" {} \;
echo "USERNS_CLONE=$(cat /proc/sys/kernel/unprivileged_userns_clone 2>/dev/null || echo unavailable)"
echo "MAX_USER_NAMESPACES=$(cat /proc/sys/user/max_user_namespaces 2>/dev/null || echo unavailable)"
echo DIRECT_DEPS
ldd "$CHROME" | grep -Ei "expat|pango|font|xml|cups|X11" || true
echo OWNERS
while read -r library; do
  test -z "$library" || dpkg-query -S "$(readlink -f "$library")" || true
done < <(ldd "$CHROME" | awk "/expat|pango/{print \$3}" | sort -u)
echo SANDBOX_TEST
set +e
node - <<"NODE"
const { chromium } = require("/app/node_modules/playwright");
(async () => {
  const browser = await chromium.launch({
    headless: true,
    chromiumSandbox: true,
    env: {
      HOME: "/tmp",
      TMPDIR: "/tmp",
      PATH: process.env.PATH,
      PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH,
      LANG: "C.UTF-8",
    },
  });
  try {
    const context = await browser.newContext({ javaScriptEnabled: false, serviceWorkers: "block" });
    const page = await context.newPage();
    await context.route("**/*", route => route.abort("blockedbyclient"));
    await page.setContent("<p lang=ja>Japanese sandbox PDF</p>");
    const pdf = await page.pdf();
    if (pdf.subarray(0, 5).toString() !== "%PDF-") throw new Error("invalid PDF");
    console.log(`CHROMIUM_SANDBOX_PDF=PASS bytes=${pdf.length}`);
    await context.close();
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(`CHROMIUM_SANDBOX_PDF=FAIL ${error.message}`);
  process.exit(2);
});
NODE
SANDBOX_STATUS=$?
set -e
echo "SANDBOX_STATUS=$SANDBOX_STATUS"
if (( SANDBOX_STATUS != 0 )); then
  echo "SANDBOX_GATE=FAIL"
  exit "$SANDBOX_STATUS"
fi
echo "SANDBOX_GATE=PASS"
'
