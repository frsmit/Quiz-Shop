<#
  Lets other computers on the network reach the backend through Windows
  Firewall. Used by "Start Quiz Assistant.bat" share.

    open-firewall.ps1 -Port 9090 -Check   exit 0 if nothing needs changing
    open-firewall.ps1 -Port 9090          make the changes (run as administrator)

  Two things can stand in the way:
  1. No inbound rule allows the port. One is added, for every network
     profile, since Windows often files office Wi-Fi as "Public".
  2. An inbound Block rule for node.exe. Windows creates one whenever its
     "Allow Node.js to communicate on these networks?" prompt is dismissed,
     and a Block rule beats any Allow rule. Those rules are disabled, not
     deleted, and only for the node.exe that runs the backend; re-enable them
     in "Windows Defender Firewall with Advanced Security" to undo.
#>
param(
  [Parameter(Mandatory = $true)][int]$Port,
  [switch]$Check
)

$ErrorActionPreference = 'Stop'
$ruleName = "Quiz Assistant backend (TCP $Port)"
$node = (Get-Command node -ErrorAction SilentlyContinue).Source

$allow = Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue |
  Where-Object { $_.Enabled -eq 'True' -and $_.Action -eq 'Allow' }

$blocks = @()
if ($node) {
  $blocks = @(
    Get-NetFirewallApplicationFilter -ErrorAction SilentlyContinue |
      Where-Object { $_.Program -and ([Environment]::ExpandEnvironmentVariables($_.Program) -ieq $node) } |
      Get-NetFirewallRule -ErrorAction SilentlyContinue |
      Where-Object { $_.Direction -eq 'Inbound' -and $_.Action -eq 'Block' -and $_.Enabled -eq 'True' }
  )
}

if ($Check) {
  if ($allow -and $blocks.Count -eq 0) { exit 0 }
  exit 1
}

$failed = $false
if (-not $allow) {
  try {
    Remove-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue
    New-NetFirewallRule -DisplayName $ruleName -Direction Inbound -Action Allow `
      -Protocol TCP -LocalPort $Port -Profile Any | Out-Null
  } catch {
    Write-Host "  Could not add the rule for port ${Port}: $($_.Exception.Message)"
    $failed = $true
  }
}
foreach ($rule in $blocks) {
  try {
    Disable-NetFirewallRule -Name $rule.Name
  } catch {
    # Rules pushed by IT policy cannot be changed locally.
    Write-Host "  Could not disable '$($rule.DisplayName)': $($_.Exception.Message)"
    $failed = $true
  }
}
if ($failed) { exit 1 }
exit 0
