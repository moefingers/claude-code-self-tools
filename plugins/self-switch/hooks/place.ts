// A placed script (claude-slot.ps1, claude-layout.ps1) in the state folder: the PowerShell that puts one there, and the reading of
// its version line. Only self-switch places them (register.ts placeShippedScripts). One script per placement does all of it, as
// INSTALL_LAUNCHER does for the launcher (shared/hooks/machine.ts): the bytes go to a new temporary file (CreateNew, no sharing),
// that file is hashed on disk against the pin before anything is renamed, the copy it replaces is kept first as
// `<name>.bak-<first 8 hex>` (made once, from the bytes it replaces), the rename is Replace with [NullString]::Value (or Move
// when there is no copy), the temporary file is deleted in `finally`, the target is read back and hashed, and one line is
// appended to placed.log. A link (the state folder, the target, the temporary file, the .bak or placed.log) refuses.
// Its first output line says what happened: `placed <previous hash or none> <pin>`, `same`, `kept` (a copy at a higher version
// than this one stays; the same version with other bytes is edited or broken, so it is replaced), or `failed: <why>`. A line
// `warning: ...` after a `placed` says the placed.log line was not appended.
//
// This module has no value imports: scripts/placement-script.test.mjs loads it under plain Node, which resolves no
// extensionless specifier. The quoting function is passed in (placementScript's second argument).

/** What a placement needs: the state folder, the file name, the copy's version line prefix and version, the pin, and the bytes. */
export type PlacementInput = {
  readonly state: string
  readonly name: string
  readonly prefix: string
  readonly version: number
  readonly pin: string
  readonly base64: string
}

/** The version a script's text says on its `<prefix><n>` line, or undefined when it has none. */
export function placedVersion(text: string, prefix: string): number | undefined {
  // JavaScript takes the multiline flag as an argument, never as an inline (?m). [0-9], not \d, which matches other digits too.
  const found = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([0-9]{1,6})\\r?$`, 'm').exec(text)
  return found === null ? undefined : Number(found[1])
}

/** The first line of a placement's output, when it has one: what it did, as the module's comment says. */
export function placementOutcome(stdout: string): string {
  return stdout.split(/\r?\n/)[0] ?? ''
}

/**
 * The PowerShell that does one placement (see the comment above). `quote` is psQuote (shared/hooks/machine.ts), which the caller
 * passes; each input is a single-quoted literal through it, and no other text from outside is put in the script.
 */
export function placementScript(input: PlacementInput, quote: (text: string) => string): string {
  const literal = (text: string): string => `'${quote(text)}'`
  return [
    `$state = ${literal(input.state)}`,
    `$name = ${literal(input.name)}`,
    `$prefix = ${literal(input.prefix)}`,
    `$version = ${input.version}`,
    `$pin = ${literal(input.pin)}`,
    `$b64 = ${literal(input.base64)}`,
    PLACEMENT_BODY,
  ].join('\n')
}

const PLACEMENT_BODY = String.raw`$ErrorActionPreference = 'Stop'
$utf8 = New-Object Text.UTF8Encoding($false)
$tab = [string][char]9
function Test-Link($p) {
  if (-not ([IO.File]::Exists($p) -or [IO.Directory]::Exists($p))) { return $false }
  return (([IO.File]::GetAttributes($p)) -band [IO.FileAttributes]::ReparsePoint) -ne 0
}
function Get-Hash($bytes) {
  $h = [Security.Cryptography.SHA256]::Create()
  try { return ([BitConverter]::ToString($h.ComputeHash($bytes))).Replace('-', '').ToLowerInvariant() } finally { $h.Dispose() }
}
function Get-Version($bytes) {
  $m = [regex]::Match($utf8.GetString($bytes), '(?m)^' + [regex]::Escape($prefix) + '([0-9]{1,6})\r?$')
  if ($m.Success) { return [int]$m.Groups[1].Value }
  return -1
}
function Invoke-Placement {
  $path = Join-Path $state $name
  $log = Join-Path $state 'placed.log'
  $tmp = $null
  try {
    if (Test-Link $state) { throw ($state + ' is a symbolic link or junction') }
    if (Test-Link $path) { throw ($path + ' is a symbolic link or junction') }
    if (Test-Link $log) { throw ($log + ' is a symbolic link or junction') }
    $oldHash = 'none'
    $oldBytes = $null
    if ([IO.File]::Exists($path)) {
      $oldBytes = [IO.File]::ReadAllBytes($path)
      $oldHash = Get-Hash $oldBytes
      if ($oldHash -ceq $pin) { return 'same' }
      if ((Get-Version $oldBytes) -gt $version) { return 'kept' }
    }
    [void][IO.Directory]::CreateDirectory($state)
    if ($null -ne $oldBytes) {
      $bak = $path + '.bak-' + $oldHash.Substring(0, 8)
      if (Test-Link $bak) { throw ($bak + ' is a symbolic link or junction') }
      if (-not [IO.File]::Exists($bak)) {
        $bakStream = [IO.File]::Open($bak, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
        try { $bakStream.Write($oldBytes, 0, $oldBytes.Length); $bakStream.Flush($true) } finally { $bakStream.Dispose() }
      }
    }
    $tmp = $path + '.' + [guid]::NewGuid().ToString('N') + '.tmp'
    if (Test-Link $tmp) { throw ($tmp + ' is a symbolic link or junction') }
    $bytes = [Convert]::FromBase64String($b64)
    $stream = [IO.File]::Open($tmp, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    try { $stream.Write($bytes, 0, $bytes.Length); $stream.Flush($true) } finally { $stream.Dispose() }
    if ((Get-Hash ([IO.File]::ReadAllBytes($tmp))) -cne $pin) { throw 'the new copy on disk does not have the SHA-256 it pins' }
    if ([IO.File]::Exists($path)) { [IO.File]::Replace($tmp, $path, [NullString]::Value) } else { [IO.File]::Move($tmp, $path) }
    if ((Get-Hash ([IO.File]::ReadAllBytes($path))) -cne $pin) { throw 'it was renamed into place, but reads back with another SHA-256' }
    $line = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ss.fffZ', [Globalization.CultureInfo]::InvariantCulture) + $tab + $name + $tab + $oldHash + $tab + $pin
    $result = 'placed ' + $oldHash + ' ' + $pin
    try { Add-Content -LiteralPath $log -Value $line -Encoding ASCII } catch { $result = @($result, ('warning: placed.log was not appended (' + $_.Exception.Message + ')')) }
    return $result
  } finally {
    try { if ($null -ne $tmp -and [IO.File]::Exists($tmp)) { [IO.File]::Delete($tmp) } } catch { }
  }
}
try {
  Write-Output (Invoke-Placement)
} catch {
  Write-Output ('failed: ' + $_.Exception.Message)
}
`
