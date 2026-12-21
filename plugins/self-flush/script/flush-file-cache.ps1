$env:PATH = 'C:\Windows\System32'
$env:PSModulePath = 'C:\Windows\System32\WindowsPowerShell\v1.0\Modules'
# flush-file-cache.ps1: empties Windows' system file cache, and logs one line.
#
# Part of self-flush (claude-code-self-tools, plugins/self-flush/script/flush-file-cache.ps1). The person's own setup
# (/FlushFileCacheSetup) copies it to C:\Program Files\MachineAdmin\flush-file-cache.ps1, a folder only administrators can
# change, and registers the scheduled task \MachineAdmin\FlushFileCache, which runs it as SYSTEM:
#   C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "C:\Program Files\MachineAdmin\flush-file-cache.ps1"
# The task takes no argument, and this script takes no input: it reads no argument, no file but its own log, no environment
# variable and no module of anyone's own.
#
# It calls no command but its own functions. A SYSTEM task gets the machine's PATH, which often holds a folder a user can
# write in, and PowerShell looks a command's name up on PATH before it loads the module that has it (Get-Date.ps1 in such
# a folder would run as SYSTEM). So the first two statements set PATH and the module path to Windows' own, and everything
# else is .NET or a Windows call made through a dynamic assembly in memory (a compile would write a source file and a
# library into a temp folder). Free memory is read by a Windows call, which has no counter name to translate.
#
# The cache's pages move to the standby list, so they count as free memory again. Nothing is deleted or written but the log,
# C:\ProgramData\MachineAdmin\flush-file-cache.log, which gets one line (past 256 KB it is first cut to its last 128 KB):
#   <UTC time>Z flushed; available <n> MB -> <m> MB     or     <UTC time>Z failed: <why>
# A reading of free memory that fails is logged as 0 MB, and never stops the flush.
$ErrorActionPreference = 'Stop'
$LogPath = 'C:\ProgramData\MachineAdmin\flush-file-cache.log'
$LogLimit = 262144
$LogKept = 131072

# One call of a Windows library, added to the dynamic type: its own name in the library, and its parameters as a list of types.
function Add-Call($type, $library, $name, $returns, [Type[]]$parameters) {
  $method = $type.DefinePInvokeMethod($name, $library, $name, [Reflection.MethodAttributes]'Public, Static, PinvokeImpl', [Reflection.CallingConventions]::Standard, $returns, $parameters, [Runtime.InteropServices.CallingConvention]::Winapi, [Runtime.InteropServices.CharSet]::Unicode)
  $method.SetImplementationFlags([Reflection.MethodImplAttributes]::PreserveSig)
}

# The calls the flush needs: free memory, the privilege that lets a process trim the cache, then the trim.
function New-Native {
  $assembly = [AppDomain]::CurrentDomain.DefineDynamicAssembly([Reflection.AssemblyName]::new('SelfFlushNative'), [Reflection.Emit.AssemblyBuilderAccess]::Run)
  $type = $assembly.DefineDynamicModule('SelfFlushNative').DefineType('Native', [Reflection.TypeAttributes]'Public, Abstract, Sealed')
  $ptr = [IntPtr]
  Add-Call $type 'kernel32.dll' 'GlobalMemoryStatusEx' ([bool]) @($ptr)
  Add-Call $type 'kernel32.dll' 'GetCurrentProcess' $ptr @()
  Add-Call $type 'advapi32.dll' 'OpenProcessToken' ([bool]) @($ptr, [uint32], $ptr.MakeByRefType())
  Add-Call $type 'advapi32.dll' 'LookupPrivilegeValueW' ([bool]) @([string], [string], $ptr)
  Add-Call $type 'advapi32.dll' 'AdjustTokenPrivileges' ([bool]) @($ptr, [bool], $ptr, [uint32], $ptr, $ptr)
  Add-Call $type 'kernel32.dll' 'SetSystemFileCacheSize' ([bool]) @([UIntPtr], [UIntPtr], [uint32])
  Add-Call $type 'kernel32.dll' 'GetLastError' ([uint32]) @()
  return $type.CreateType()
}

function Invoke-Native($native, [string]$name, [object[]]$arguments) {
  return $native.GetMethod($name).Invoke($null, $arguments)
}

function Stop-Native($native, [string]$what) {
  throw ($what + ' failed with Windows error ' + (Invoke-Native $native 'GetLastError' @()))
}

# Free memory in MB: ullAvailPhys of a MEMORYSTATUSEX (64 bytes, its length in the first four, the field at offset 16). A
# reading that fails is 0, and never stops the flush.
function Get-AvailableMB($native) {
  try {
    $status = [Runtime.InteropServices.Marshal]::AllocHGlobal(64)
    try {
      [Runtime.InteropServices.Marshal]::WriteInt32($status, 0, 64)
      if (-not (Invoke-Native $native 'GlobalMemoryStatusEx' @($status))) { return 0 }
      return [int]([Runtime.InteropServices.Marshal]::ReadInt64($status, 16) / 1048576)
    } finally { [Runtime.InteropServices.Marshal]::FreeHGlobal($status) }
  } catch { return 0 }
}

function Invoke-Flush($native) {
  $arguments = [object[]]@((Invoke-Native $native 'GetCurrentProcess' @()), [uint32]0x28, [IntPtr]::Zero)
  if (-not (Invoke-Native $native 'OpenProcessToken' $arguments)) { Stop-Native $native 'OpenProcessToken' }
  $token = $arguments[2]
  # TOKEN_PRIVILEGES: a count of 1 (offset 0), the privilege's LUID (offsets 4 to 11), SE_PRIVILEGE_ENABLED (offset 12).
  $privileges = [Runtime.InteropServices.Marshal]::AllocHGlobal(16)
  try {
    [Runtime.InteropServices.Marshal]::WriteInt32($privileges, 0, 1)
    [Runtime.InteropServices.Marshal]::WriteInt32($privileges, 12, 2)
    if (-not (Invoke-Native $native 'LookupPrivilegeValueW' @($null, 'SeIncreaseQuotaPrivilege', [IntPtr]($privileges.ToInt64() + 4)))) { Stop-Native $native 'LookupPrivilegeValue' }
    if (-not (Invoke-Native $native 'AdjustTokenPrivileges' @($token, $false, $privileges, [uint32]0, [IntPtr]::Zero, [IntPtr]::Zero))) { Stop-Native $native 'AdjustTokenPrivileges' }
  } finally { [Runtime.InteropServices.Marshal]::FreeHGlobal($privileges) }
  # Both sizes (SIZE_T)-1: flush the cache. Without the privilege this fails, so a token that lacks it is never taken for a success.
  $all = [UIntPtr]::new([uint64]::MaxValue)
  if (-not (Invoke-Native $native 'SetSystemFileCacheSize' @($all, $all, [uint32]0))) { Stop-Native $native 'SetSystemFileCacheSize' }
}

# Past 256 KB the log is cut to its last 128 KB, from the start of a line. It never stops the flush.
function Limit-Log {
  try {
    $info = [IO.FileInfo]::new($LogPath)
    if (-not $info.Exists -or $info.Length -le $LogLimit) { return }
    $bytes = [IO.File]::ReadAllBytes($LogPath)
    $from = [Array]::IndexOf($bytes, [byte]10, $bytes.Length - $LogKept)
    if ($from -lt 0) { $from = $bytes.Length - 1 }
    $kept = [byte[]]::new($bytes.Length - $from - 1)
    [Array]::Copy($bytes, $from + 1, $kept, 0, $kept.Length)
    [IO.File]::WriteAllBytes($LogPath, $kept)
  } catch { }
}

$stamp = [DateTime]::UtcNow.ToString('yyyy-MM-dd HH:mm:ss', [Globalization.CultureInfo]::InvariantCulture) + 'Z'
$isFailed = $false
try {
  $native = New-Native
  $before = Get-AvailableMB $native
  Invoke-Flush $native
  [Threading.Thread]::Sleep(2000)
  $line = $stamp + ' flushed; available ' + $before + ' MB -> ' + (Get-AvailableMB $native) + ' MB'
} catch {
  $isFailed = $true
  $why = $_.Exception.Message.Replace("`r", ' ').Replace("`n", ' ')
  if ($why.Length -gt 300) { $why = $why.Substring(0, 300) }
  $line = $stamp + ' failed: ' + $why
}
Limit-Log
try { [IO.File]::AppendAllText($LogPath, $line + "`r`n") } catch { exit 1 }
if ($isFailed) { exit 1 }
