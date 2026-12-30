# libadb, vendored: what JemRec changed

The embedded ADB client: libadb-android by Muntashir Al-Islam,
<https://github.com/MuntashirAkon/libadb-android>, tag **3.1.1** (commit
`c849886`, 2025-12-08) - the source of the 3.1.1 AAR JemRec took from JitPack
until 1.14, the same classes. Dual licensed GPL-3.0-or-later OR Apache-2.0;
JemRec takes it under Apache-2.0 (NOTICE.md). The licence texts are in
`COPYING` and `LICENSES/`, as upstream ships them.

Package names are upstream's, so a diff against the tag is a diff. Every file
is the tag's, byte for byte, but for those below; `UPSTREAM.sha256` holds the
tag's hashes and `VerbatimTest` holds the tree to them. Each change is marked
`PATCHED (JemRec, <version>)` at the site. JemRec's own files here: this one,
`build.gradle.kts`, `lint.xml`, `UPSTREAM.sha256`, and the tests `OpenTest`
and `VerbatimTest`. Upstream's `AndroidPubkeyTest` runs as it came.

## Why vendored (1.14)

`AdbConnection.open` sent its OPEN and then waited once on the stream, with no
condition. The connection thread notifies the stream when adbd's OKAY comes;
adbd sends it at once, in the handler that takes the OPEN (AOSP `adb.cpp`,
`handle_packet`, `A_OPEN`, run on adbd's looper thread: `transport.cpp`), so
on loopback it follows the OPEN by milliseconds. An OKAY handled before the
opener reached its wait woke nobody, and on a stream nothing else comes to -
JemRec's one shell, `exec:sh`, waiting for input - the open waited until the
connection was closed. Every new connection's first command is JemRec's proof
that it reached the phone's shell, so the connect failed after the proof's
10 s. Measured: the Android 16 AVD, 2026-12-04 (the watchdog's line named the
wait: `AdbConnection.open`); on the JVM against a fake adbd, a probe's 2000
opens with nothing held back missed one OKAY, and its one open with the opener
held 200 ms after its OPEN waited on (2026-12-04). That rare unheld: OpenTest's
300 unheld opens passed 30 runs of 30 on upstream's wait (2026-12-05), while
its held ones fail there every time it is put back. Upstream PR #36
(2026-10-08) reports the same on a Honor phone on Android 17, with the same
wait. Upstream's master is where it was on 2025-12-08: #29's merge (8d0007a)
and a fix of pairing's close on top of it (04a2bbd, below), both pushed on
2026-06-02, were force-pushed off it about an hour after the merge (00:39
UTC on 2026-06-03; the repository's activity log, read 2026-12-05). aShellYou,
which carries a copy of libadb, fixed the same wait in it (its #600,
2026-10-03).

## The patches

### `AdbConnection.open` and `AdbStream.isOpened` (1.14)

- **The wait is for the answer, not for a notify**: `while
  (!stream.isOpened() && !stream.isClosed()) stream.wait();` under the
  stream's lock, as the connection thread's OKAY and CLSE take it. An answer
  handled before the wait is seen; one after it wakes it. `isOpened()` (new in
  `AdbStream`) is whether the OKAY came: it carries adbd's id for the stream,
  never 0 - "Neither the local-id nor the remote-id may be zero" (AOSP
  `docs/dev/protocol.md`, READY), and adbd numbers its sockets from 1
  (`sockets.cpp`). Upstream: PR #36 has this wait, with a 30 s limit.
- **A stream is listed only while the connection is up**, under the
  connection's lock, which the connection thread's cleanup also holds: listed
  before the cleanup, the cleanup closes it and the wait ends; after it, the
  open throws at once. Upstream listed it regardless, and an open listed just
  after the connection thread had ended waited for an answer nothing would
  bring. (A test cannot hold that moment open; the rest is OpenTest's.)
  Upstream: in no pull request; not sent.
- **The connection's end is said as that**: a stream closed by the
  connection's end - the cleanup closes every listed stream in the block that
  clears `mConnectionEstablished` - makes the open throw
  `IOException("Connection closed while the stream was being opened")`.
  Upstream said it as `ConnectException("Stream open actively rejected by
  remote peer.")`, which sent a reader of the log after a refusal that never
  was. That word stays for any other stream closed before the open looked:
  adbd's refusal, a CLSE with no OKAY (AOSP `adb.cpp`, `A_OPEN`), and, as
  upstream has it, a stream adbd opened and closed with nothing written - none
  of JemRec's services does that (`exec:sh` stays open; `tcpip:` and `usb:`
  write a line first, `restart_service.cpp`). Upstream: in no pull request;
  not sent.
- No timeout of its own, unlike PR #36's 30 s: JemRec opens streams only
  under its watchdog (`Watchdog.kt`, `watched`), which closes the connection
  and interrupts a block the close does not reach.

Tests: `OpenTest` - adbd's OKAY, its refusal and the connection's end, each
handled before the opener waits (on upstream's wait all three wait on:
planted 2026-12-04 and 2026-12-05), the end said as an end (planted without
it, 2026-12-05); an open after the connection ended; 300 opens as they come,
none missed.

### `AdbStream.read`, `AdbInputStream.read` (Veridian, 2026-12-29)

Upstream's #35, a CLSE racing the reader, bites here: our launch reads every shell answer to its end, and a Samsung on
Android 12 answers and closes at once. Three orders, each in `OpenTest`:

- **closed before the first read**: the wait ends on a pending close; upstream waited for ever (60 s, our own guard).
- **closed after all was read**: -1, the end; upstream threw "Stream closed." with the answer already in hand.
- **closed with bytes still buffered**: they are read first; upstream said the end and lost them.

Our own `close()` still fails the reader, as before.

## Kept as upstream has it, checked against JemRec's use (1.14)

From upstream's open PRs, which list libadb's other unbounded waits, and
from JemRec's own reading of the code it uses:

- **#33, the waits that never time out**, for a peer that goes without
  closing the connection (a Wi-Fi drop): JemRec connects and pairs only to
  adbd on the phone itself (`AdbTransport.LOOPBACK`), where the kernel ends
  the connection when either side's process ends. Its commands (open, a
  stream's read and write) run under `watched`, whose close ends the
  connection thread's read and every stream's wait (read and write wait in
  loops that end on the stream's close); the connect waits at most the
  10 s JemRec gives libadb (`AdbTransport.CONNECT_TIMEOUT_S`); the pairing has no limit of its own,
  as upstream, its peer on the phone too.
- **#35, a CLSE racing the reader**: patched since, see `AdbStream.read` above.
- **#31, an open with a time limit, a transport of one's own**, and a
  reversed success check in `Builder.connect`: JemRec bounds opens with its
  watchdog, connects over the socket, and never calls `Builder.connect` - the
  connection manager builds and connects itself.
- **The all-accepting `X509TrustManager`** (`SslUtils`): ADB's TLS takes trust
  from the pairing, not a certificate; JemRec proves the far end is the phone's
  shell before using a session (`lint.xml`).
- **Pairing's cleanup after a failed start** (`PairingConnectionCtx.close`,
  `PairingAuthCtx.createAlice`): a start that fails before the SPAKE2 context
  is made - the connect, the handshake, the key export - leaves `close()` to
  throw a NullPointerException on what was never set, which
  try-with-resources adds to the real error as suppressed. JemRec keeps only
  whether the pairing succeeded (`AdbTransport.pair`, `PairingService`), so it
  is never seen. No socket is left open: Conscrypt closes its own on a failed
  handshake (`ConscryptEngineSocket.startHandshake`, 2.10.0), and closing its
  input stream closes it after one. And if SPAKE2's first message fails,
  `createAlice` drops its native context unfreed - one small allocation, on a
  pairing that fails anyway. Upstream wrote `close()`'s null checks as
  04a2bbd, on top of #29's move to Bouncy Castle's TLS, and took both off
  master about an hour later.
- **RSA with no padding** (`AndroidPubkey.adbAuthSign`): it is ADB's own auth
  signature, PKCS#1 v1.5 over SHA-1, its padding written out by hand
  (`RSA_SHA_PKCS1_SIGNATURE_PADDING`) before the raw RSA, as adbd checks it
  on a classic port's AUTH (on Wireless debugging's port, TLS takes its place).

## Build (JemRec, 2026-12-06)

The sources are the tag's; these are the Gradle settings this module takes
from the app, and the reason for each. `build.gradle.kts` is JemRec's own file.

- **`compileSdk` 37.1 becomes 36.** The app compiles at 36 and CI installs
  `platforms;android-36` only. The sources compile against 36 unchanged
  (`:libadb:assembleDebug` on rise, JDK 21, AGP 8.10.1).
- **`buildToolsVersion` 36.0.0 becomes 35.0.0.** CI installs `build-tools;35.0.0`.
- **Toolchain JDK 21 kept.** The bytes of javac's output follow its major
  (shellserver/build.sh says so); CI's `apk` job therefore runs `setup-java` 21.
- **Conscrypt not added.** `SslUtils` loads `org.conscrypt.OpenSSLProvider` only
  if it is on the classpath, and `PairingConnectionCtx` reaches
  `com.android.org.conscrypt.Conscrypt` by reflection, which the platform
  ships. The app declares no Conscrypt, so none is added here; a device on the
  reflection path is the one JemRec runs (to check on a phone, not on rise).
- **spake2-android** comes from JitPack, through an `exclusiveContent` filter in
  `settings.gradle.kts` for its group only.
- **lint.xml and `warningsAsErrors` kept** as upstream's gate, unchanged.

## Noticing a new tag

Dependabot never sees a library copied in as source: it reads Gradle's
declarations, and its `vendor` option is for Bundler and Go modules only
(GitHub's Dependabot options reference, read 2026-12-05). Instead, once a week
`.github/workflows/libadb-upstream.yml` runs `tools/libadb_upstream.py`,
which fails when upstream has a tag past both the one vendored and the
newest one looked at, or its master has moved past the commit last looked at
- a merge of one of the pull requests above moves it. All three are in
`UPSTREAM.sha256`'s header. Then: rebase (below), or, having looked and taken
nothing, move the "looked at" lines to that tag and master's commit, and say
why in the commit. The record holds one tag looked at: a tag this cannot
order (say 3.2.0-rc1), declined, is news again once that line moves to a
later tag - upstream has had none such (10 tags, all X.Y.Z, 2026-12-05). A
merge and a force-push away between two of the weekly runs go unseen, as on
2026-06-02.
GitHub mails a scheduled run's failure to whoever created
the workflow, or last changed its cron line; and in a public repository it
turns scheduled workflows off after 60 days with no activity, when the
watch is silent until it is turned on again (GitHub's docs, "Notifications
for workflow runs" and "Events that trigger workflows", read 2026-12-05).

## Rebasing onto a new tag

1. Copy the new tag's `libadb/src` over this one's; regenerate
   `UPSTREAM.sha256` (its first lines say how).
2. Re-apply the patches above, each marked in place; `VerbatimTest` lists the
   files that may differ.
3. `./gradlew :libadb:testDebugUnitTest :libadb:lintDebug`, then the emulator
   checks (the transport: every check).
