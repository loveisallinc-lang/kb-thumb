# Task Scheduler: OKPOS sales -> store sheet, at logon + every hour at :15 (script exits fast when nothing to fill)
$dir = $PSScriptRoot
$action = New-ScheduledTaskAction -Execute "wscript.exe" -Argument "`"$dir\run_sales_hidden.vbs`"" -WorkingDirectory $dir
$t1 = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$t1.Delay = "PT4M"
$t2 = New-ScheduledTaskTrigger -Once -At ((Get-Date).Date.AddMinutes(15)) -RepetitionInterval (New-TimeSpan -Hours 1)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 15) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName "KPOPBABY OKPOS sales" -Action $action -Trigger @($t1, $t2) -Settings $settings -Description "OKPOS daily product sales -> store sheet sales tab (kpopbaby-okpos/okpos_sales.mjs)" -Force | Out-Null
Get-ScheduledTask -TaskName "KPOPBABY OKPOS sales" | Select-Object TaskName, State
