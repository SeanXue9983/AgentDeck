// Run with `node --test scripts/start-daemon-win-test.mjs`. Named *-test.mjs on purpose:
// `node --test` finds it by default, while vitest (which cannot run node:test files)
// does not collect it.
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { firstFreePort, joinListen, parseNetstat, parseTasklistName, splitListen, uiUrls } from "./start-daemon-win.mjs";

test("splitListen reads host, bracketed IPv6 and a bare port", () => {
  assert.deepEqual(splitListen("0.0.0.0:6768"), { host: "0.0.0.0", port: 6768 });
  assert.deepEqual(splitListen("[::1]:7000"), { host: "::1", port: 7000 });
  assert.deepEqual(splitListen("6768"), { host: "", port: 6768 });
});

test("joinListen is the inverse of splitListen", () => {
  assert.equal(joinListen("0.0.0.0", 6769), "0.0.0.0:6769");
  assert.equal(joinListen("::1", 7000), "[::1]:7000");
  assert.equal(joinListen("", 6768), "0.0.0.0:6768");
});

test("parseNetstat keeps listening TCP sockets with their port and pid", () => {
  const sockets = parseNetstat([
    "Active Connections",
    "",
    "  Proto  Local Address          Foreign Address        State           PID",
    "  TCP    0.0.0.0:6768           0.0.0.0:0              LISTENING       8928",
    "  TCP    127.0.0.1:6768         0.0.0.0:0              LISTENING       22176",
    "  TCP    192.168.2.15:12606     2.31.102.87:443        ESTABLISHED     8928",
    "  TCP    127.0.0.1:12577        127.0.0.1:6768         TIME_WAIT       0",
    "  UDP    0.0.0.0:5353           *:*                                    1234",
    "",
  ].join("\r\n"));
  assert.deepEqual(sockets, [
    { local: "0.0.0.0:6768", port: 6768, pid: 8928 },
    { local: "127.0.0.1:6768", port: 6768, pid: 22176 },
  ]);
});

test("firstFreePort skips ports with a listener on any address", () => {
  const sockets = parseNetstat(
    [
      "  TCP    0.0.0.0:6768           0.0.0.0:0              LISTENING       8928",
      "  TCP    127.0.0.1:6769         0.0.0.0:0              LISTENING       22176",
      "  TCP    127.0.0.1:6771         0.0.0.0:0              LISTENING       22176",
    ].join("\n"),
  );
  assert.equal(firstFreePort(sockets, 6769), 6770);
  assert.equal(firstFreePort(sockets, 6768, 2), null);
  assert.equal(firstFreePort([], 6768), 6768);
});

test("parseTasklistName reads the image name and nothing from an empty listing", () => {
  assert.equal(parseTasklistName('"Orca.exe","22176","Console","1","123,456 K"\r\n'), "Orca.exe");
  assert.equal(parseTasklistName("INFO: No tasks are running which match the specified criteria.\r\n"), null);
  assert.equal(parseTasklistName(""), null);
});

test("uiUrls lists localhost plus the LAN address on a wildcard bind, preferring a physical adapter", () => {
  const networkInterfaces = {
    "VMware Network Adapter VMnet8": [{ family: "IPv4", address: "192.168.21.1", internal: false }],
    WLAN: [{ family: "IPv4", address: "192.168.2.15", internal: false }],
    "Loopback Pseudo-Interface 1": [{ family: "IPv4", address: "127.0.0.1", internal: true }],
  };
  assert.deepEqual(uiUrls("0.0.0.0:6769", networkInterfaces), [
    "http://localhost:6769/",
    "http://192.168.2.15:6769/",
  ]);
  assert.deepEqual(uiUrls("127.0.0.1:7000", networkInterfaces), ["http://127.0.0.1:7000/"]);
  assert.deepEqual(uiUrls("[::1]:7000", networkInterfaces), ["http://[::1]:7000/"]);
});
