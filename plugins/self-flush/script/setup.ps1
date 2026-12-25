# setup.ps1: what runs elevated, once, so that the person can empty Windows' file cache without a prompt again.
#
# Part of self-flush (claude-code-self-tools, plugins/self-flush/script/setup.ps1). /FlushFileCacheSetup starts it with the
# person's own Enter and Windows' own permission prompt, from a command line that carries its SHA-256: the elevated side reads
# this file's bytes once, compares their hash with the one on its command line, and runs those same bytes from memory, never
# the file again. It takes the person's SID, a literal checked against a SID's shape, read where the person is signed in:
# when another administrator's password is typed at the prompt, this process is that administrator.
#
# A refusal says why in one line and ends with its own exit code, which the plugin turns into words:
#   3 the setup file changed (the command line's own check)   4 not a SID   5 not elevated
#   6 a link, or a folder, in one of the two folders          7 a folder owned by another account, or open to writing by one
#   8 a folder that was not there is not what was made        9 the script carried is not the one it was made with
#   10 the installed script is not the one carried            11 the task or its Task Scheduler folder is owned by another account
#   12 the task, read back, is not what was set               13 Windows is not in C:\Windows
#   1 any other error
#
# What it does, in this order:
#   0. The task's own folder and the task: refuses when either exists and Administrators or SYSTEM don't own it.
#   1. C:\Program Files\MachineAdmin and C:\ProgramData\MachineAdmin. One that is not there is made with its final rights in
#      one step (owner Administrators; SYSTEM and Administrators in full control; Users read and run; nothing inherited),
#      and read back: owner and rights must be exactly those, or a folder that was slipped in meanwhile is refused. One that
#      is there is refused unless it is no link, holds no link or folder, is owned by Administrators or SYSTEM, and no
#      allow entry gives anyone but SYSTEM, Administrators or TrustedInstaller a right to write, add, delete, change
#      rights or take ownership; then its rights are set as above (icacls on a folder passes inherited rights on to the files
#      in it; no file in it is opened or changed by name but the script and the log below). A handle opened on a folder
#      while it was still loose outlives the change until a restart.
#   2. C:\Program Files\MachineAdmin\flush-file-cache.ps1: the shipped script, whose bytes are in this file as FlushBase64,
#      checked against FlushSha256 before and after, written as a new file (an old one is deleted first), read again in
#      place. The log, if there is one: its last 256 KB, only the lines of the log's own shape, in a new file.
#   3. The task \MachineAdmin\FlushFileCache: it runs Windows PowerShell 5.1, by its full path, as SYSTEM with the highest
#      privileges, with -NoProfile, on that one script, with no other argument.
#   4. The task's and its folder's security descriptors: SYSTEM and Administrators in full control; the person may read the
#      task and start it, nothing more. The task's action and principal, and both owners and rights, are read back.
# To undo it, run both lines in a terminal opened as administrator, each by a full path or a module's name. The two folders
# stay, empty and closed to users, and so do the empty Task Scheduler folder \MachineAdmin and the setup file in the plugin's
# data folder:
#   C:\Windows\System32\schtasks.exe /delete /tn "\MachineAdmin\FlushFileCache" /f
#   Microsoft.PowerShell.Management\Remove-Item -LiteralPath 'C:\Program Files\MachineAdmin\flush-file-cache.ps1', 'C:\ProgramData\MachineAdmin\flush-file-cache.log' -Force
param([Parameter(Mandatory = $true)][string]$UserSid)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$Dir = 'C:\Program Files\MachineAdmin'
$LogDir = 'C:\ProgramData\MachineAdmin'
$Script = 'C:\Program Files\MachineAdmin\flush-file-cache.ps1'
$Log = 'C:\ProgramData\MachineAdmin\flush-file-cache.log'
$Shell = 'C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe'
$Icacls = 'C:\Windows\System32\icacls.exe'
$TaskArguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "C:\Program Files\MachineAdmin\flush-file-cache.ps1"'
$FolderSddl = 'O:BAG:BAD:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x1200a9;;;BU)'
$LogLine = '^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}Z (flushed; available \d{1,9} MB -> \d{1,9} MB|failed: .{1,500})\z'
$Administrators = 'S-1-5-32-544'
$System = 'S-1-5-18'
$TrustedInstaller = 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464'
# Rights that write, add, delete, change rights or take ownership, generic ones and "maximum allowed" among them.
$WriteBits = 0x530D0156
# The shipped flush script, and its SHA-256: written here by scripts/embed-flush.mjs, never by hand.
$FlushSha256 = '2a15ab93ec855e296ad1a618d21710c3447a4d2fa1cdb2f06ea795f6f45a2832'
$FlushBase64 = 'JGVudjpQQVRIID0gJ0M6XFdpbmRvd3NcU3lzdGVtMzInCiRlbnY6UFNNb2R1bGVQYXRoID0gJ0M6XFdpbmRvd3NcU3lzdGVtMzJcV2luZG93c1Bvd2VyU2hlbGxcdjEuMFxNb2R1bGVzJwojIGZsdXNoLWZpbGUtY2FjaGUucHMxOiBlbXB0aWVzIFdpbmRvd3MnIHN5c3RlbSBmaWxlIGNhY2hlLCBhbmQgbG9ncyBvbmUgbGluZS4KIwojIFBhcnQgb2Ygc2VsZi1mbHVzaCAoY2xhdWRlLWNvZGUtc2VsZi10b29scywgcGx1Z2lucy9zZWxmLWZsdXNoL3NjcmlwdC9mbHVzaC1maWxlLWNhY2hlLnBzMSkuIFRoZSBwZXJzb24ncyBvd24gc2V0dXAKIyAoL0ZsdXNoRmlsZUNhY2hlU2V0dXApIGNvcGllcyBpdCB0byBDOlxQcm9ncmFtIEZpbGVzXE1hY2hpbmVBZG1pblxmbHVzaC1maWxlLWNhY2hlLnBzMSwgYSBmb2xkZXIgb25seSBhZG1pbmlzdHJhdG9ycyBjYW4KIyBjaGFuZ2UsIGFuZCByZWdpc3RlcnMgdGhlIHNjaGVkdWxlZCB0YXNrIFxNYWNoaW5lQWRtaW5cRmx1c2hGaWxlQ2FjaGUsIHdoaWNoIHJ1bnMgaXQgYXMgU1lTVEVNOgojICAgQzpcV2luZG93c1xTeXN0ZW0zMlxXaW5kb3dzUG93ZXJTaGVsbFx2MS4wXHBvd2Vyc2hlbGwuZXhlIC1Ob1Byb2ZpbGUgLU5vbkludGVyYWN0aXZlIC1FeGVjdXRpb25Qb2xpY3kgQnlwYXNzIC1GaWxlICJDOlxQcm9ncmFtIEZpbGVzXE1hY2hpbmVBZG1pblxmbHVzaC1maWxlLWNhY2hlLnBzMSIKIyBUaGUgdGFzayB0YWtlcyBubyBhcmd1bWVudCwgYW5kIHRoaXMgc2NyaXB0IHRha2VzIG5vIGlucHV0OiBpdCByZWFkcyBubyBhcmd1bWVudCwgbm8gZmlsZSBidXQgaXRzIG93biBsb2csIG5vIGVudmlyb25tZW50CiMgdmFyaWFibGUgYW5kIG5vIG1vZHVsZSBvZiBhbnlvbmUncyBvd24uCiMKIyBJdCBjYWxscyBubyBjb21tYW5kIGJ1dCBpdHMgb3duIGZ1bmN0aW9ucy4gQSBTWVNURU0gdGFzayBnZXRzIHRoZSBtYWNoaW5lJ3MgUEFUSCwgd2hpY2ggb2Z0ZW4gaG9sZHMgYSBmb2xkZXIgYSB1c2VyIGNhbgojIHdyaXRlIGluLCBhbmQgUG93ZXJTaGVsbCBsb29rcyBhIGNvbW1hbmQncyBuYW1lIHVwIG9uIFBBVEggYmVmb3JlIGl0IGxvYWRzIHRoZSBtb2R1bGUgdGhhdCBoYXMgaXQgKEdldC1EYXRlLnBzMSBpbiBzdWNoCiMgYSBmb2xkZXIgd291bGQgcnVuIGFzIFNZU1RFTSkuIFNvIHRoZSBmaXJzdCB0d28gc3RhdGVtZW50cyBzZXQgUEFUSCBhbmQgdGhlIG1vZHVsZSBwYXRoIHRvIFdpbmRvd3MnIG93biwgYW5kIGV2ZXJ5dGhpbmcKIyBlbHNlIGlzIC5ORVQgb3IgYSBXaW5kb3dzIGNhbGwgbWFkZSB0aHJvdWdoIGEgZHluYW1pYyBhc3NlbWJseSBpbiBtZW1vcnkgKGEgY29tcGlsZSB3b3VsZCB3cml0ZSBhIHNvdXJjZSBmaWxlIGFuZCBhCiMgbGlicmFyeSBpbnRvIGEgdGVtcCBmb2xkZXIpLiBGcmVlIG1lbW9yeSBpcyByZWFkIGJ5IGEgV2luZG93cyBjYWxsLCB3aGljaCBoYXMgbm8gY291bnRlciBuYW1lIHRvIHRyYW5zbGF0ZS4KIwojIFRoZSBjYWNoZSdzIHBhZ2VzIG1vdmUgdG8gdGhlIHN0YW5kYnkgbGlzdCwgc28gdGhleSBjb3VudCBhcyBmcmVlIG1lbW9yeSBhZ2Fpbi4gTm90aGluZyBpcyBkZWxldGVkIG9yIHdyaXR0ZW4gYnV0IHRoZSBsb2csCiMgQzpcUHJvZ3JhbURhdGFcTWFjaGluZUFkbWluXGZsdXNoLWZpbGUtY2FjaGUubG9nLCB3aGljaCBnZXRzIG9uZSBsaW5lIChwYXN0IDI1NiBLQiBpdCBpcyBmaXJzdCBjdXQgdG8gaXRzIGxhc3QgMTI4IEtCKToKIyAgIDxVVEMgdGltZT5aIGZsdXNoZWQ7IGF2YWlsYWJsZSA8bj4gTUIgLT4gPG0+IE1CICAgICBvciAgICAgPFVUQyB0aW1lPlogZmFpbGVkOiA8d2h5PgojIEEgcmVhZGluZyBvZiBmcmVlIG1lbW9yeSB0aGF0IGZhaWxzIGlzIGxvZ2dlZCBhcyAwIE1CLCBhbmQgbmV2ZXIgc3RvcHMgdGhlIGZsdXNoLgokRXJyb3JBY3Rpb25QcmVmZXJlbmNlID0gJ1N0b3AnCiRMb2dQYXRoID0gJ0M6XFByb2dyYW1EYXRhXE1hY2hpbmVBZG1pblxmbHVzaC1maWxlLWNhY2hlLmxvZycKJExvZ0xpbWl0ID0gMjYyMTQ0CiRMb2dLZXB0ID0gMTMxMDcyCgojIE9uZSBjYWxsIG9mIGEgV2luZG93cyBsaWJyYXJ5LCBhZGRlZCB0byB0aGUgZHluYW1pYyB0eXBlOiBpdHMgb3duIG5hbWUgaW4gdGhlIGxpYnJhcnksIGFuZCBpdHMgcGFyYW1ldGVycyBhcyBhIGxpc3Qgb2YgdHlwZXMuCmZ1bmN0aW9uIEFkZC1DYWxsKCR0eXBlLCAkbGlicmFyeSwgJG5hbWUsICRyZXR1cm5zLCBbVHlwZVtdXSRwYXJhbWV0ZXJzKSB7CiAgJG1ldGhvZCA9ICR0eXBlLkRlZmluZVBJbnZva2VNZXRob2QoJG5hbWUsICRsaWJyYXJ5LCAkbmFtZSwgW1JlZmxlY3Rpb24uTWV0aG9kQXR0cmlidXRlc10nUHVibGljLCBTdGF0aWMsIFBpbnZva2VJbXBsJywgW1JlZmxlY3Rpb24uQ2FsbGluZ0NvbnZlbnRpb25zXTo6U3RhbmRhcmQsICRyZXR1cm5zLCAkcGFyYW1ldGVycywgW1J1bnRpbWUuSW50ZXJvcFNlcnZpY2VzLkNhbGxpbmdDb252ZW50aW9uXTo6V2luYXBpLCBbUnVudGltZS5JbnRlcm9wU2VydmljZXMuQ2hhclNldF06OlVuaWNvZGUpCiAgJG1ldGhvZC5TZXRJbXBsZW1lbnRhdGlvbkZsYWdzKFtSZWZsZWN0aW9uLk1ldGhvZEltcGxBdHRyaWJ1dGVzXTo6UHJlc2VydmVTaWcpCn0KCiMgVGhlIGNhbGxzIHRoZSBmbHVzaCBuZWVkczogZnJlZSBtZW1vcnksIHRoZSBwcml2aWxlZ2UgdGhhdCBsZXRzIGEgcHJvY2VzcyB0cmltIHRoZSBjYWNoZSwgdGhlbiB0aGUgdHJpbS4KZnVuY3Rpb24gTmV3LU5hdGl2ZSB7CiAgJGFzc2VtYmx5ID0gW0FwcERvbWFpbl06OkN1cnJlbnREb21haW4uRGVmaW5lRHluYW1pY0Fzc2VtYmx5KFtSZWZsZWN0aW9uLkFzc2VtYmx5TmFtZV06Om5ldygnU2VsZkZsdXNoTmF0aXZlJyksIFtSZWZsZWN0aW9uLkVtaXQuQXNzZW1ibHlCdWlsZGVyQWNjZXNzXTo6UnVuKQogICR0eXBlID0gJGFzc2VtYmx5LkRlZmluZUR5bmFtaWNNb2R1bGUoJ1NlbGZGbHVzaE5hdGl2ZScpLkRlZmluZVR5cGUoJ05hdGl2ZScsIFtSZWZsZWN0aW9uLlR5cGVBdHRyaWJ1dGVzXSdQdWJsaWMsIEFic3RyYWN0LCBTZWFsZWQnKQogICRwdHIgPSBbSW50UHRyXQogIEFkZC1DYWxsICR0eXBlICdrZXJuZWwzMi5kbGwnICdHbG9iYWxNZW1vcnlTdGF0dXNFeCcgKFtib29sXSkgQCgkcHRyKQogIEFkZC1DYWxsICR0eXBlICdrZXJuZWwzMi5kbGwnICdHZXRDdXJyZW50UHJvY2VzcycgJHB0ciBAKCkKICBBZGQtQ2FsbCAkdHlwZSAnYWR2YXBpMzIuZGxsJyAnT3BlblByb2Nlc3NUb2tlbicgKFtib29sXSkgQCgkcHRyLCBbdWludDMyXSwgJHB0ci5NYWtlQnlSZWZUeXBlKCkpCiAgQWRkLUNhbGwgJHR5cGUgJ2FkdmFwaTMyLmRsbCcgJ0xvb2t1cFByaXZpbGVnZVZhbHVlVycgKFtib29sXSkgQChbc3RyaW5nXSwgW3N0cmluZ10sICRwdHIpCiAgQWRkLUNhbGwgJHR5cGUgJ2FkdmFwaTMyLmRsbCcgJ0FkanVzdFRva2VuUHJpdmlsZWdlcycgKFtib29sXSkgQCgkcHRyLCBbYm9vbF0sICRwdHIsIFt1aW50MzJdLCAkcHRyLCAkcHRyKQogIEFkZC1DYWxsICR0eXBlICdrZXJuZWwzMi5kbGwnICdTZXRTeXN0ZW1GaWxlQ2FjaGVTaXplJyAoW2Jvb2xdKSBAKFtVSW50UHRyXSwgW1VJbnRQdHJdLCBbdWludDMyXSkKICBBZGQtQ2FsbCAkdHlwZSAna2VybmVsMzIuZGxsJyAnR2V0TGFzdEVycm9yJyAoW3VpbnQzMl0pIEAoKQogIHJldHVybiAkdHlwZS5DcmVhdGVUeXBlKCkKfQoKZnVuY3Rpb24gSW52b2tlLU5hdGl2ZSgkbmF0aXZlLCBbc3RyaW5nXSRuYW1lLCBbb2JqZWN0W11dJGFyZ3VtZW50cykgewogIHJldHVybiAkbmF0aXZlLkdldE1ldGhvZCgkbmFtZSkuSW52b2tlKCRudWxsLCAkYXJndW1lbnRzKQp9CgpmdW5jdGlvbiBTdG9wLU5hdGl2ZSgkbmF0aXZlLCBbc3RyaW5nXSR3aGF0KSB7CiAgdGhyb3cgKCR3aGF0ICsgJyBmYWlsZWQgd2l0aCBXaW5kb3dzIGVycm9yICcgKyAoSW52b2tlLU5hdGl2ZSAkbmF0aXZlICdHZXRMYXN0RXJyb3InIEAoKSkpCn0KCiMgRnJlZSBtZW1vcnkgaW4gTUI6IHVsbEF2YWlsUGh5cyBvZiBhIE1FTU9SWVNUQVRVU0VYICg2NCBieXRlcywgaXRzIGxlbmd0aCBpbiB0aGUgZmlyc3QgZm91ciwgdGhlIGZpZWxkIGF0IG9mZnNldCAxNikuIEEKIyByZWFkaW5nIHRoYXQgZmFpbHMgaXMgMCwgYW5kIG5ldmVyIHN0b3BzIHRoZSBmbHVzaC4KZnVuY3Rpb24gR2V0LUF2YWlsYWJsZU1CKCRuYXRpdmUpIHsKICB0cnkgewogICAgJHN0YXR1cyA9IFtSdW50aW1lLkludGVyb3BTZXJ2aWNlcy5NYXJzaGFsXTo6QWxsb2NIR2xvYmFsKDY0KQogICAgdHJ5IHsKICAgICAgW1J1bnRpbWUuSW50ZXJvcFNlcnZpY2VzLk1hcnNoYWxdOjpXcml0ZUludDMyKCRzdGF0dXMsIDAsIDY0KQogICAgICBpZiAoLW5vdCAoSW52b2tlLU5hdGl2ZSAkbmF0aXZlICdHbG9iYWxNZW1vcnlTdGF0dXNFeCcgQCgkc3RhdHVzKSkpIHsgcmV0dXJuIDAgfQogICAgICByZXR1cm4gW2ludF0oW1J1bnRpbWUuSW50ZXJvcFNlcnZpY2VzLk1hcnNoYWxdOjpSZWFkSW50NjQoJHN0YXR1cywgMTYpIC8gMTA0ODU3NikKICAgIH0gZmluYWxseSB7IFtSdW50aW1lLkludGVyb3BTZXJ2aWNlcy5NYXJzaGFsXTo6RnJlZUhHbG9iYWwoJHN0YXR1cykgfQogIH0gY2F0Y2ggeyByZXR1cm4gMCB9Cn0KCmZ1bmN0aW9uIEludm9rZS1GbHVzaCgkbmF0aXZlKSB7CiAgJGFyZ3VtZW50cyA9IFtvYmplY3RbXV1AKChJbnZva2UtTmF0aXZlICRuYXRpdmUgJ0dldEN1cnJlbnRQcm9jZXNzJyBAKCkpLCBbdWludDMyXTB4MjgsIFtJbnRQdHJdOjpaZXJvKQogIGlmICgtbm90IChJbnZva2UtTmF0aXZlICRuYXRpdmUgJ09wZW5Qcm9jZXNzVG9rZW4nICRhcmd1bWVudHMpKSB7IFN0b3AtTmF0aXZlICRuYXRpdmUgJ09wZW5Qcm9jZXNzVG9rZW4nIH0KICAkdG9rZW4gPSAkYXJndW1lbnRzWzJdCiAgIyBUT0tFTl9QUklWSUxFR0VTOiBhIGNvdW50IG9mIDEgKG9mZnNldCAwKSwgdGhlIHByaXZpbGVnZSdzIExVSUQgKG9mZnNldHMgNCB0byAxMSksIFNFX1BSSVZJTEVHRV9FTkFCTEVEIChvZmZzZXQgMTIpLgogICRwcml2aWxlZ2VzID0gW1J1bnRpbWUuSW50ZXJvcFNlcnZpY2VzLk1hcnNoYWxdOjpBbGxvY0hHbG9iYWwoMTYpCiAgdHJ5IHsKICAgIFtSdW50aW1lLkludGVyb3BTZXJ2aWNlcy5NYXJzaGFsXTo6V3JpdGVJbnQzMigkcHJpdmlsZWdlcywgMCwgMSkKICAgIFtSdW50aW1lLkludGVyb3BTZXJ2aWNlcy5NYXJzaGFsXTo6V3JpdGVJbnQzMigkcHJpdmlsZWdlcywgMTIsIDIpCiAgICBpZiAoLW5vdCAoSW52b2tlLU5hdGl2ZSAkbmF0aXZlICdMb29rdXBQcml2aWxlZ2VWYWx1ZVcnIEAoJG51bGwsICdTZUluY3JlYXNlUXVvdGFQcml2aWxlZ2UnLCBbSW50UHRyXSgkcHJpdmlsZWdlcy5Ub0ludDY0KCkgKyA0KSkpKSB7IFN0b3AtTmF0aXZlICRuYXRpdmUgJ0xvb2t1cFByaXZpbGVnZVZhbHVlJyB9CiAgICBpZiAoLW5vdCAoSW52b2tlLU5hdGl2ZSAkbmF0aXZlICdBZGp1c3RUb2tlblByaXZpbGVnZXMnIEAoJHRva2VuLCAkZmFsc2UsICRwcml2aWxlZ2VzLCBbdWludDMyXTAsIFtJbnRQdHJdOjpaZXJvLCBbSW50UHRyXTo6WmVybykpKSB7IFN0b3AtTmF0aXZlICRuYXRpdmUgJ0FkanVzdFRva2VuUHJpdmlsZWdlcycgfQogIH0gZmluYWxseSB7IFtSdW50aW1lLkludGVyb3BTZXJ2aWNlcy5NYXJzaGFsXTo6RnJlZUhHbG9iYWwoJHByaXZpbGVnZXMpIH0KICAjIEJvdGggc2l6ZXMgKFNJWkVfVCktMTogZmx1c2ggdGhlIGNhY2hlLiBXaXRob3V0IHRoZSBwcml2aWxlZ2UgdGhpcyBmYWlscywgc28gYSB0b2tlbiB0aGF0IGxhY2tzIGl0IGlzIG5ldmVyIHRha2VuIGZvciBhIHN1Y2Nlc3MuCiAgJGFsbCA9IFtVSW50UHRyXTo6bmV3KFt1aW50NjRdOjpNYXhWYWx1ZSkKICBpZiAoLW5vdCAoSW52b2tlLU5hdGl2ZSAkbmF0aXZlICdTZXRTeXN0ZW1GaWxlQ2FjaGVTaXplJyBAKCRhbGwsICRhbGwsIFt1aW50MzJdMCkpKSB7IFN0b3AtTmF0aXZlICRuYXRpdmUgJ1NldFN5c3RlbUZpbGVDYWNoZVNpemUnIH0KfQoKIyBQYXN0IDI1NiBLQiB0aGUgbG9nIGlzIGN1dCB0byBpdHMgbGFzdCAxMjggS0IsIGZyb20gdGhlIHN0YXJ0IG9mIGEgbGluZS4gSXQgbmV2ZXIgc3RvcHMgdGhlIGZsdXNoLgpmdW5jdGlvbiBMaW1pdC1Mb2cgewogIHRyeSB7CiAgICAkaW5mbyA9IFtJTy5GaWxlSW5mb106Om5ldygkTG9nUGF0aCkKICAgIGlmICgtbm90ICRpbmZvLkV4aXN0cyAtb3IgJGluZm8uTGVuZ3RoIC1sZSAkTG9nTGltaXQpIHsgcmV0dXJuIH0KICAgICRieXRlcyA9IFtJTy5GaWxlXTo6UmVhZEFsbEJ5dGVzKCRMb2dQYXRoKQogICAgJGZyb20gPSBbQXJyYXldOjpJbmRleE9mKCRieXRlcywgW2J5dGVdMTAsICRieXRlcy5MZW5ndGggLSAkTG9nS2VwdCkKICAgIGlmICgkZnJvbSAtbHQgMCkgeyAkZnJvbSA9ICRieXRlcy5MZW5ndGggLSAxIH0KICAgICRrZXB0ID0gW2J5dGVbXV06Om5ldygkYnl0ZXMuTGVuZ3RoIC0gJGZyb20gLSAxKQogICAgW0FycmF5XTo6Q29weSgkYnl0ZXMsICRmcm9tICsgMSwgJGtlcHQsIDAsICRrZXB0Lkxlbmd0aCkKICAgIFtJTy5GaWxlXTo6V3JpdGVBbGxCeXRlcygkTG9nUGF0aCwgJGtlcHQpCiAgfSBjYXRjaCB7IH0KfQoKJHN0YW1wID0gW0RhdGVUaW1lXTo6VXRjTm93LlRvU3RyaW5nKCd5eXl5LU1NLWRkIEhIOm1tOnNzJywgW0dsb2JhbGl6YXRpb24uQ3VsdHVyZUluZm9dOjpJbnZhcmlhbnRDdWx0dXJlKSArICdaJwokaXNGYWlsZWQgPSAkZmFsc2UKdHJ5IHsKICAkbmF0aXZlID0gTmV3LU5hdGl2ZQogICRiZWZvcmUgPSBHZXQtQXZhaWxhYmxlTUIgJG5hdGl2ZQogIEludm9rZS1GbHVzaCAkbmF0aXZlCiAgW1RocmVhZGluZy5UaHJlYWRdOjpTbGVlcCgyMDAwKQogICRsaW5lID0gJHN0YW1wICsgJyBmbHVzaGVkOyBhdmFpbGFibGUgJyArICRiZWZvcmUgKyAnIE1CIC0+ICcgKyAoR2V0LUF2YWlsYWJsZU1CICRuYXRpdmUpICsgJyBNQicKfSBjYXRjaCB7CiAgJGlzRmFpbGVkID0gJHRydWUKICAkd2h5ID0gJF8uRXhjZXB0aW9uLk1lc3NhZ2UuUmVwbGFjZSgiYHIiLCAnICcpLlJlcGxhY2UoImBuIiwgJyAnKQogIGlmICgkd2h5Lkxlbmd0aCAtZ3QgMzAwKSB7ICR3aHkgPSAkd2h5LlN1YnN0cmluZygwLCAzMDApIH0KICAkbGluZSA9ICRzdGFtcCArICcgZmFpbGVkOiAnICsgJHdoeQp9CkxpbWl0LUxvZwp0cnkgeyBbSU8uRmlsZV06OkFwcGVuZEFsbFRleHQoJExvZ1BhdGgsICRsaW5lICsgImByYG4iKSB9IGNhdGNoIHsgZXhpdCAxIH0KaWYgKCRpc0ZhaWxlZCkgeyBleGl0IDEgfQo='

function Stop-Setup([int]$code, [string]$why) {
  Write-Output ('self-flush: ' + $why + ' (exit code ' + $code + ')')
  exit $code
}

# An account's SID: a local or domain one (S-1-5-21-...) or a Microsoft Entra one (S-1-12-1-...), never a well-known one.
if ($UserSid -cnotmatch '^(S-1-5-21(-\d{1,10}){4}|S-1-12-1(-\d{1,10}){4})\z') { Stop-Setup 4 'the person''s SID is not an account''s SID' }
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Stop-Setup 5 'this is not an elevated process' }
# Every path here is a literal under C:\Windows: on a drive where users may be able to make that folder themselves, nothing is done.
if ([Environment]::GetFolderPath([Environment+SpecialFolder]::Windows) -ine 'C:\Windows') { Stop-Setup 13 'Windows is not in C:\Windows, where every path of this setup is' }

function Get-Sha256([byte[]]$bytes) {
  $hasher = [Security.Cryptography.SHA256]::Create()
  try { return [BitConverter]::ToString($hasher.ComputeHash($bytes)).Replace('-', '').ToLowerInvariant() } finally { $hasher.Dispose() }
}

function Invoke-Icacls {
  & $Icacls @args | Out-Null
  if ($LASTEXITCODE -ne 0) { throw ('icacls ' + ($args -join ' ') + ' failed with exit code ' + $LASTEXITCODE) }
}

function Test-Link([string]$path) { return ([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint) -ne 0 }

function Test-Administrators([string]$sid) { return $sid -ceq $Administrators -or $sid -ceq $System }

function Get-Owner($security) { return $security.GetOwner([Security.Principal.SecurityIdentifier]).Value }

# The owner of a Task Scheduler folder or task, from its descriptor as SDDL.
function Get-SddlOwner([string]$sddl) { return (New-Object Security.AccessControl.RawSecurityDescriptor($sddl)).Owner.Value }

# Refuses a folder that is a link, or holds a link or a folder: what is left holds files alone, so no rights change can reach
# anywhere else. The attributes are read of the entry itself; a link is never followed. A hard link is no reparse point, so
# it passes here: which is why no file in a folder is opened or changed by name but the script and the log.
function Assert-Plain([string]$folder) {
  if (Test-Link $folder) { Stop-Setup 6 ($folder + ' is a link. Nothing was changed.') }
  foreach ($entry in [IO.Directory]::EnumerateFileSystemEntries($folder)) {
    if ((Test-Link $entry) -or [IO.Directory]::Exists($entry)) { Stop-Setup 6 ($entry + ' is a link or a folder. Nothing was changed.') }
  }
}

# A folder that is there is closed when Administrators or SYSTEM own it and no allow entry gives anyone else a right to write.
function Assert-Closed([string]$folder) {
  $security = [IO.Directory]::GetAccessControl($folder)
  $owner = Get-Owner $security
  if (-not (Test-Administrators $owner)) { Stop-Setup 7 ($folder + ' is owned by another account (' + $owner + '). Nothing was changed.') }
  foreach ($rule in $security.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
    if ($rule.AccessControlType -ne 'Allow') { continue }
    $sid = $rule.IdentityReference.Value
    if ((Test-Administrators $sid) -or $sid -ceq $TrustedInstaller) { continue }
    if (([int]$rule.FileSystemRights -band $WriteBits) -ne 0) { Stop-Setup 7 ($folder + ' lets ' + $sid + ' write in it. Nothing was changed.') }
  }
}

function Get-RuleText($security) {
  return @($security.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | ForEach-Object { $_.AccessControlType.ToString() + ':' + $_.IdentityReference.Value + ':' + [int]$_.FileSystemRights + ':' + $_.InheritanceFlags + ':' + $_.PropagationFlags + ':' + $_.IsInherited } | Sort-Object)
}

# A folder this setup made is exactly what it made: owned by Administrators, rights protected, and these three entries.
function Assert-Exact([string]$folder) {
  $wanted = New-Object Security.AccessControl.DirectorySecurity
  $wanted.SetSecurityDescriptorSddlForm($FolderSddl)
  $security = [IO.Directory]::GetAccessControl($folder)
  $isExact = (Get-Owner $security) -ceq $Administrators -and $security.AreAccessRulesProtected -and ((Get-RuleText $security) -join '|') -ceq ((Get-RuleText $wanted) -join '|')
  if (-not $isExact) { Stop-Setup 8 ($folder + ' is not what was made: something else made it first. Nothing more was changed.') }
}

function Protect-Folder([string]$folder) {
  if ([IO.Directory]::Exists($folder)) {
    Assert-Plain $folder
    Assert-Closed $folder
    # Nobody unelevated can plant anything in it: its own list, not inherited, and the person's own entry removed.
    Invoke-Icacls $folder /L /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-32-545:(OI)(CI)RX' /C /Q
    Invoke-Icacls $folder /L /remove:g ('*' + $UserSid) /C /Q
    Assert-Plain $folder
    Assert-Closed $folder
  } else {
    $security = New-Object Security.AccessControl.DirectorySecurity
    $security.SetSecurityDescriptorSddlForm($FolderSddl)
    [void][IO.Directory]::CreateDirectory($folder, $security)
    Assert-Exact $folder
    Assert-Plain $folder
  }
}

# A new file, with the rights its folder gives: never one that is already there.
function Write-NewFile([string]$path, [byte[]]$bytes) {
  $stream = [IO.File]::Open($path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
  try { $stream.Write($bytes, 0, $bytes.Length) } finally { $stream.Dispose() }
}

function Get-LogLines {
  if (-not [IO.File]::Exists($Log)) { return @() }
  $stream = [IO.File]::Open($Log, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
  try {
    $take = [int][Math]::Min($stream.Length, 262144)
    [void]$stream.Seek($stream.Length - $take, [IO.SeekOrigin]::Begin)
    $raw = New-Object byte[] $take
    $got = 0
    while ($got -lt $take) {
      $read = $stream.Read($raw, $got, $take - $got)
      if ($read -le 0) { break }
      $got += $read
    }
  } finally { $stream.Dispose() }
  return @(([Text.Encoding]::ASCII.GetString($raw, 0, $got) -split '\r?\n') | Where-Object { $_ -cmatch $LogLine })
}

# 0. The task's folder and the task: not owned by another account.
$service = [Activator]::CreateInstance([Type]::GetTypeFromCLSID('0F87369F-A4E5-4CFC-BD3E-73E6154572DD'))
$service.Connect()
$taskFolder = $null
try { $taskFolder = $service.GetFolder('\MachineAdmin') } catch { $taskFolder = $null }
if ($null -ne $taskFolder) {
  $owners = @(Get-SddlOwner $taskFolder.GetSecurityDescriptor(1))
  $task = $null
  try { $task = $taskFolder.GetTask('FlushFileCache') } catch { $task = $null }
  if ($null -ne $task) { $owners += Get-SddlOwner $task.GetSecurityDescriptor(1) }
  foreach ($owner in $owners) { if (-not (Test-Administrators $owner)) { Stop-Setup 11 ('The task folder \MachineAdmin or its task is owned by another account (' + $owner + '). Nothing was changed.') } }
}

# 1. The folders and their rights.
Protect-Folder $Dir
Protect-Folder $LogDir

# 2. The script: new, checked before and after; the log's own lines kept in a new file.
$bytes = [Convert]::FromBase64String($FlushBase64)
if ((Get-Sha256 $bytes) -cne $FlushSha256) { Stop-Setup 9 'the script this setup carries is not the one it was made with. Nothing more was changed.' }
$logLines = @(Get-LogLines)
if ([IO.File]::Exists($Script)) { [IO.File]::Delete($Script) }
Write-NewFile $Script $bytes
if ((Test-Link $Script) -or (Get-Sha256 ([IO.File]::ReadAllBytes($Script))) -cne $FlushSha256) { Stop-Setup 10 ($Script + ' is not the script this setup carries.') }
if ([IO.File]::Exists($Log)) { [IO.File]::Delete($Log) }
if ($logLines.Count -gt 0) { Write-NewFile $Log ([Text.Encoding]::ASCII.GetBytes((($logLines | ForEach-Object { $_ + "`r`n" }) -join ''))) }

# 3. The task. -Force replaces an earlier one of the same name.
$action = New-ScheduledTaskAction -Execute $Shell -Argument $TaskArguments
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 15) -MultipleInstances IgnoreNew
[void](Register-ScheduledTask -TaskPath '\MachineAdmin\' -TaskName 'FlushFileCache' -Action $action -Principal $principal -Settings $settings -Description 'Empties the system file cache. Takes no input. Log: C:\ProgramData\MachineAdmin\flush-file-cache.log' -Force)

# 4. The descriptors: the task's, then its folder's. The person may read and start the task, and nothing more.
$service.GetFolder('\MachineAdmin').GetTask('FlushFileCache').SetSecurityDescriptor(('O:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;GRGX;;;' + $UserSid + ')'), 0)
$service.GetFolder('\MachineAdmin').SetSecurityDescriptor(('O:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;GR;;;' + $UserSid + ')'), 0)

# Read back, by what the rights mean: Task Scheduler stores a descriptor in its own form (it may drop the protected flag, turn a
# generic right into its file-right equivalent, or add a read entry for SYSTEM). So: Administrators own it; SYSTEM and
# Administrators hold full control; the person holds some right and none that writes, adds, deletes, changes rights or takes
# ownership; nobody else holds anything, and no entry is a deny. Anything else ends the setup, saying what it found.
function Assert-Descriptor([string]$sddl, [string]$what) {
  $descriptor = New-Object Security.AccessControl.RawSecurityDescriptor($sddl)
  $isOk = Test-Administrators (Get-SddlOwner $sddl)
  # Variable names are not case-sensitive, and a function sees its caller's: nothing here may be named like $System or $Administrators.
  $systemRights = [long]0
  $administratorsRights = [long]0
  $personRights = [long]0
  foreach ($ace in $descriptor.DiscretionaryAcl) {
    $mask = [long][BitConverter]::ToUInt32([BitConverter]::GetBytes([int]$ace.AccessMask), 0)
    $sid = $ace.SecurityIdentifier.Value
    if ($ace.AceType -ne [Security.AccessControl.AceType]::AccessAllowed) { $isOk = $false }
    elseif ($sid -ceq $System) { $systemRights = $systemRights -bor $mask }
    elseif ($sid -ceq $Administrators) { $administratorsRights = $administratorsRights -bor $mask }
    elseif ($sid -ceq $UserSid -and ($mask -band $WriteBits) -eq 0) { $personRights = $personRights -bor $mask }
    else { $isOk = $false }
  }
  # Full control in file rights (2032127), or generic all (268435456).
  $isFull = { param([long]$rights) return (($rights -band 2032127) -eq 2032127) -or (($rights -band 268435456) -ne 0) }
  if (-not ($isOk -and (& $isFull $systemRights) -and (& $isFull $administratorsRights) -and $personRights -ne 0)) { Stop-Setup 12 ('Windows kept other owner or rights on ' + $what + ' than the setup set: ' + $sddl) }
}
# The task as Task Scheduler holds it: the action and the principal are the ones set (as the plugin's own check from outside reads them).
function Assert-Task {
  $registered = [xml]$service.GetFolder('\MachineAdmin').GetTask('FlushFileCache').Xml
  $run = $registered.Task.Actions.Exec
  $who = $registered.Task.Principals.Principal
  $isSame = ([string]$run.Command) -ieq $Shell -and ([string]$run.Arguments) -ceq $TaskArguments -and (([string]$who.UserId) -ceq $System -or ([string]$who.UserId) -ieq 'SYSTEM') -and ([string]$who.RunLevel) -ceq 'HighestAvailable'
  if (-not $isSame) { Stop-Setup 12 'Task Scheduler holds another action or principal for the task than the setup set' }
}
Assert-Task
Assert-Descriptor $service.GetFolder('\MachineAdmin').GetTask('FlushFileCache').GetSecurityDescriptor(5) 'the task'
Assert-Descriptor $service.GetFolder('\MachineAdmin').GetSecurityDescriptor(5) 'its folder'
Write-Output 'self-flush: set up. Windows PowerShell now empties the file cache as SYSTEM when the task \MachineAdmin\FlushFileCache is started.'
