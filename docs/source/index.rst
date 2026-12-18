Consolieri documentation
========================

Consolieri is a desktop host console manager for SSH, local shells, RDP, and VNC.

VNC sessions open as mosaic panes through a local WebSocket-to-TCP proxy
(``VncProxy`` on ``127.0.0.1``) and the noVNC client (``VncPane``): connect /
disconnect / reconnect states, optional password prompt, viewport scaling on
pane resize, and toolbar actions (Ctrl+Alt+Del, Reconnect, Disconnect). VNC
passwords stay in local credentials and are stripped from portable exports.

RDP sessions use a local WebSocket proxy (``RdpProxy`` on ``127.0.0.1``) and the
IronRDP renderer (``RdpPane``): Connecting / Connected / Disconnected / Error
states, toolbar actions (Ctrl+Alt+Del, Reconnect, Disconnect), in-pane reconnect,
canvas scaling that fits the mosaic pane while preserving aspect ratio, and an
optional RDP domain on the profile (``extra.rdpDomain``). Opening a host from the
host list without an explicit protocol returns a placeholder session first; when
the main process resolves the transport, the status update refreshes
``protocol``, ``proxyUrl`` and ``rdpDestination`` so the pane shows ``RdpPane``
or ``VncPane`` instead of a terminal (GitHub #14). RDP passwords are never
written to connection logs or portable exports.

Published site: https://atai.github.io/consolieri-desktop/

Terminal and workspace performance (PERF-1)
-------------------------------------------

The desktop app batches and coalesces hot paths so multi-session workspaces stay
responsive:

- **SSH UTF-8 decoding** — ``SshSession`` uses a streaming ``StringDecoder('utf8')``
  per stdout and stderr stream so multi-byte characters split across TCP chunks
  are reassembled without ``U+FFFD`` replacement characters.
- **Batched session IPC** — ``SessionManager`` joins consecutive ``data`` chunks
  for each session within about one animation frame (~16 ms) into a single
  ``session:data`` message, and flushes pending output before ``session:exit``
  or status transitions. The connection log window receives only ``session:log``;
  data / exit / status are not duplicated to that window.
- **WebGL lifecycle** — terminals in hidden workspace tabs dispose their
  ``WebglAddon`` (falling back to canvas/DOM) and re-attach WebGL when the tab
  becomes active again, without disposing the xterm instance or losing
  scrollback.
- **Resize coalescing** — ``TerminalPane`` / ``TerminalService`` coalesce
  ``ResizeObserver`` bursts to at most one fit and one ``sessions.resize`` per
  animation frame, and skip the IPC when cols/rows are unchanged.

Prerequisites
-------------

- Node.js 20+

pnpm is bundled in the repo (``devDependencies``). You do **not** need a global
``pnpm`` install.

Setup
-----

.. code-block:: bash

   # First time (fresh clone) — bootstrap with npx if pnpm is not on PATH:
   npx pnpm install

   # Afterwards, or if node_modules already exists:
   npm run install:deps
   # postinstall downloads Electron (if needed) and rebuilds node-pty for Electron
   npm run rebuild-native     # optional re-run if local terminals break after Electron upgrades

.. note::

   If install scripts were skipped, run ``npm run install:electron`` then
   ``npm run rebuild-native``.

Development
-----------

.. code-block:: bash

   npm run dev

``npm run dev`` runs a full ``electron-vite build`` first, then starts the
dev server — so the app always launches with the latest compiled
main/preload/renderer bundles.

For hot-reload only (skip pre-build):

.. code-block:: bash

   node scripts/pnpm.mjs --filter @consoleri/desktop dev:watch

If you have ``pnpm`` on PATH, ``pnpm dev`` works the same way.

Build and test
--------------

.. code-block:: bash

   npm run build
   npm run package
   npm run test

Build this documentation locally
--------------------------------

.. code-block:: bash

   python3 -m venv docs/.venv
   docs/.venv/bin/pip install -r docs/requirements.txt
   cd docs && make html

Open ``docs/build/html/index.html`` in a browser.

.. toctree::
   :maxdepth: 2
   :caption: Contents

   release
   ci-secrets
   agent
