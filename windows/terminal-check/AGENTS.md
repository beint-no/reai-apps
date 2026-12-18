# ReAI Terminal Check for Windows

Build from the repository root with `tools/windows/build.ps1 -App terminal-check-windows`. WinUI 3 and .NET. The startup check invokes Run self-test in CI. Keep TCP and checkout logic in Core.

This stand-alone diagnostic has no ReAI API access or payment SDK. Direct Nexi calls use only temporary simulator credentials in memory. The separate SmartPOS pilot pairs over HTTPS to a trusted register server. Keep provider keys off the desktop, distinguish live and simulator, bind every action to the staged order and never send a new purchase to recover an unknown result. The drawer check is status-only. Keep t-19 validation, HTTPS, redirect blocking and recovery with the same ID and decision. Cloud checks are TLS only to documented provider hosts. Never open serial ports during enumeration. Keep both platform versions aligned. Limit the listener to one private register address and one expected peer for 60 seconds. Close incoming sockets without reading or writing data. The self-test stays on loopback. Never connect the simulated checkout to the listener.

Verify self-test, cancellation, a wrong source, a matching source and port conflicts. A lost simulated reply must block retry until a late result resolves the same attempt. Keep temporary checks outside Git.
