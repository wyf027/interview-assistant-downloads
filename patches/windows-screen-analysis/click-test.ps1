param([int]$X, [int]$Y)
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class ScreenReaderTestInput
{
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll", SetLastError=true)] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint x, uint y, uint data, UIntPtr extra);
}
'@
$null = [ScreenReaderTestInput]::SetProcessDpiAwarenessContext([IntPtr](-4))
if (-not [ScreenReaderTestInput]::SetCursorPos($X, $Y)) { throw 'Cannot position the Windows test cursor' }
[ScreenReaderTestInput]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 60
[ScreenReaderTestInput]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
