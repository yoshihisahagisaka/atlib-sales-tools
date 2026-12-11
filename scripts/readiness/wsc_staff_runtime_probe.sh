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
echo NORMAL_PDF_LOADED_LIBRARIES
node - <<"NODE"
const fs = require("node:fs");
const { chromium } = require("/app/node_modules/playwright");
function descendants(pid, found = new Set()) {
  if (found.has(pid)) return found;
  found.add(pid);
  try {
    const children = fs.readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8").trim().split(/\s+/).filter(Boolean).map(Number);
    for (const child of children) descendants(child, found);
  } catch {}
  return found;
}
(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ javaScriptEnabled: false, serviceWorkers: "block" });
    const page = await context.newPage();
    await context.route("**/*", route => route.abort("blockedbyclient"));
    await page.setContent("<!doctype html><html lang=ja><body><p>承認済み正常系相当の日本語PDF</p></body></html>");
    const pdf = await page.pdf({ format: "A4", printBackground: true });
    if (pdf.subarray(0, 5).toString() !== "%PDF-") throw new Error("invalid PDF");
    const root = process.pid;
    const libraries = new Set();
    if (root) for (const pid of descendants(root)) {
      try {
        for (const line of fs.readFileSync(`/proc/${pid}/maps`, "utf8").split("\n")) {
          const file = line.match(/\s(\/[^ ]+)$/)?.[1];
          if (file && /(expat|pango)/i.test(file)) libraries.add(file);
        }
      } catch {}
    }
    console.log(`NORMAL_PDF=PASS bytes=${pdf.length}`);
    for (const file of [...libraries].sort()) console.log(`LOADED_LIBRARY=${file}`);
    await context.close();
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(`NORMAL_PDF=FAIL ${error.message}`);
  process.exit(3);
});
NODE
'
