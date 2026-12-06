[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet("Register", "Start", "Stop", "Status")]
    [string]$Action
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$script:ProjectRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot ".."))
$script:EntryPoint = [System.IO.Path]::GetFullPath((Join-Path $script:ProjectRoot "dist\index.js"))
$script:RunnerPath = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot "run-bot.vbs"))
$script:EnvFile = Join-Path $script:ProjectRoot ".env"
$script:TaskPath = "\"
$script:WscriptPath = [System.IO.Path]::GetFullPath((Get-Command wscript.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source)
$script:NodePath = [System.IO.Path]::GetFullPath((Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source)
$currentIdentity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
$script:CurrentSid = $currentIdentity.User.Value

$sha256 = [System.Security.Cryptography.SHA256]::Create()
try {
    $sidBytes = [System.Text.Encoding]::UTF8.GetBytes($script:CurrentSid)
    $sidHash = [System.BitConverter]::ToString($sha256.ComputeHash($sidBytes)).Replace("-", "").Substring(0, 12).ToLowerInvariant()
}
finally {
    $sha256.Dispose()
}
$script:TaskName = "AnonymousQuestionsBot-$sidHash"
$script:TaskDescription = "Anonymous Q&A bot | root=$($script:ProjectRoot) | user=$($script:CurrentSid)"
$script:LegacyArguments = '"' + $script:EntryPoint + '"'
$script:ExpectedArguments = '//B //NoLogo "' + $script:RunnerPath + '" "' + $script:NodePath + '"'

function Resolve-IdentitySid {
    param([string]$Identity)

    if ([string]::IsNullOrWhiteSpace($Identity)) {
        return $null
    }

    if ($Identity -match "^S-\d-\d+(-\d+)+$") {
        return $Identity
    }

    try {
        $account = New-Object -TypeName System.Security.Principal.NTAccount -ArgumentList $Identity
        return $account.Translate([System.Security.Principal.SecurityIdentifier]).Value
    }
    catch {
        return $null
    }
}

function Get-OwnScheduledTask {
    try {
        $tasks = @(Get-ScheduledTask -TaskPath $script:TaskPath -ErrorAction Stop)
    }
    catch {
        if ($_.CategoryInfo.Category -eq [System.Management.Automation.ErrorCategory]::ObjectNotFound) {
            return $null
        }

        throw "Не удалось безопасно проверить задачу Планировщика."
    }

    foreach ($task in $tasks) {
        if ($task.TaskName -eq $script:TaskName) {
            return $task
        }
    }

    return $null
}

function Assert-ExpectedTask {
    param([Parameter(Mandatory = $true)]$Task)

    $principalSid = Resolve-IdentitySid $Task.Principal.UserId
    if ($principalSid -ne $script:CurrentSid) {
        throw "Задача с таким именем принадлежит другому пользователю. Операция отменена."
    }

    if ($Task.Description -cne $script:TaskDescription) {
        throw "Конфигурация задачи не совпадает с этой копией проекта. Операция отменена."
    }

    if (@($Task.Actions).Count -ne 1) {
        throw "У задачи неожиданное число действий. Операция отменена."
    }

    $taskAction = $Task.Actions[0]
    $actionPath = [System.IO.Path]::GetFullPath([string]$taskAction.Execute)
    $isHiddenRunner = $actionPath -ieq $script:WscriptPath -and [string]$taskAction.Arguments -ceq $script:ExpectedArguments
    $isLegacyNode = $actionPath -ieq $script:NodePath -and [string]$taskAction.Arguments -ceq $script:LegacyArguments
    if (-not $isHiddenRunner -and -not $isLegacyNode) {
        throw "Путь или команда запуска не совпадает с этой копией проекта. Операция отменена."
    }

    if ([System.IO.Path]::GetFullPath([string]$taskAction.WorkingDirectory) -ine $script:ProjectRoot) {
        throw "Рабочая папка задачи не совпадает с этой копией проекта. Операция отменена."
    }

    if ($Task.Principal.LogonType -notin @("Interactive", "InteractiveToken")) {
        throw "Задача настроена не для интерактивного входа текущего пользователя. Операция отменена."
    }

    if ($Task.Principal.RunLevel -ne "Limited") {
        throw "Задача настроена с неожиданным уровнем привилегий. Операция отменена."
    }

    $logonTriggers = @(
        $Task.Triggers | Where-Object {
            $_.CimClass.CimClassName -eq "MSFT_TaskLogonTrigger"
        }
    )
    if ($logonTriggers.Count -ne 1) {
        throw "У задачи неожиданное расписание запуска. Операция отменена."
    }

    $triggerSid = Resolve-IdentitySid $logonTriggers[0].UserId
    if ($triggerSid -ne $script:CurrentSid) {
        throw "Задача настроена для входа другого пользователя. Операция отменена."
    }
}

function Wait-ForTaskStop {
    for ($attempt = 0; $attempt -lt 40; $attempt++) {
        $task = Get-OwnScheduledTask
        if ($null -eq $task -or $task.State -ne "Running") {
            return
        }
        Start-Sleep -Milliseconds 250
    }

    throw "Планировщик не остановил задачу вовремя."
}

function Stop-ExactBotProcesses {
    try {
        $processes = @(
            Get-CimInstance -ClassName Win32_Process -Filter "Name='node.exe'" -ErrorAction Stop |
                Where-Object {
                    $_.CommandLine -and $_.CommandLine.IndexOf($script:EntryPoint, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
                }
        )
    }
    catch {
        throw "Не удалось безопасно проверить процессы бота."
    }

    foreach ($process in $processes) {
        Stop-Process -Id ([int]$process.ProcessId) -Force -ErrorAction Stop
    }
}

function Assert-ReadyToRun {
    if (-not (Test-Path -LiteralPath $script:EnvFile -PathType Leaf)) {
        throw "Не найден .env. Создай его по образцу .env.example и заполни локально."
    }

    if (-not (Test-Path -LiteralPath $script:EntryPoint -PathType Leaf)) {
        throw "Не найден dist/index.js. Сначала выполни npm ci --ignore-scripts и npm run build."
    }
}

switch ($Action) {
    "Register" {
        Assert-ReadyToRun
        $existingTask = Get-OwnScheduledTask

        if ($null -ne $existingTask) {
            Assert-ExpectedTask $existingTask
            $existingActionPath = [System.IO.Path]::GetFullPath([string]$existingTask.Actions[0].Execute)
            if ($existingActionPath -ieq $script:WscriptPath) {
                Write-Output "Скрытая задача уже зарегистрирована для этой копии проекта."
                break
            }

            if ($existingTask.State -eq "Running") {
                Stop-ScheduledTask -TaskPath $script:TaskPath -TaskName $script:TaskName
                Wait-ForTaskStop
            }
            Stop-ExactBotProcesses
            Unregister-ScheduledTask -TaskPath $script:TaskPath -TaskName $script:TaskName -Confirm:$false
        }

        $taskAction = New-ScheduledTaskAction -Execute $script:WscriptPath -Argument $script:ExpectedArguments -WorkingDirectory $script:ProjectRoot
        $taskTrigger = New-ScheduledTaskTrigger -AtLogOn -User $currentIdentity.Name
        $taskPrincipal = New-ScheduledTaskPrincipal -UserId $currentIdentity.Name -LogonType Interactive -RunLevel Limited
        $taskSettings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1)

        Register-ScheduledTask -TaskPath $script:TaskPath -TaskName $script:TaskName -Action $taskAction -Trigger $taskTrigger -Principal $taskPrincipal -Settings $taskSettings -Description $script:TaskDescription | Out-Null

        $registeredTask = Get-OwnScheduledTask
        if ($null -eq $registeredTask) {
            throw "Планировщик не вернул созданную задачу."
        }
        Assert-ExpectedTask $registeredTask
        Write-Output "Задача зарегистрирована. Она запускается при следующем входе в Windows."
    }

    "Start" {
        Assert-ReadyToRun
        $task = Get-OwnScheduledTask
        if ($null -eq $task) {
            throw "Задача не зарегистрирована. Сначала выполни действие Register."
        }
        Assert-ExpectedTask $task
        Start-ScheduledTask -TaskPath $script:TaskPath -TaskName $script:TaskName
        Write-Output "Бот запущен через Планировщик."
    }

    "Stop" {
        $task = Get-OwnScheduledTask
        if ($null -eq $task) {
            Write-Output "Задача не зарегистрирована."
            break
        }
        Assert-ExpectedTask $task
        if ($task.State -ne "Running") {
            Stop-ExactBotProcesses
            Write-Output "Задача уже остановлена."
            break
        }
        Stop-ScheduledTask -TaskPath $script:TaskPath -TaskName $script:TaskName
        Wait-ForTaskStop
        Stop-ExactBotProcesses
        Write-Output "Бот остановлен. При следующем входе задача снова запустится."
    }

    "Status" {
        $task = Get-OwnScheduledTask
        if ($null -eq $task) {
            Write-Output "Задача не зарегистрирована."
            break
        }
        Assert-ExpectedTask $task
        $taskInfo = Get-ScheduledTaskInfo -TaskPath $script:TaskPath -TaskName $script:TaskName
        Write-Output ("Задача: {0}" -f $script:TaskName)
        Write-Output ("Состояние: {0}" -f $task.State)
        Write-Output ("Последний запуск: {0}" -f $taskInfo.LastRunTime)
        Write-Output ("Результат последнего запуска: {0}" -f $taskInfo.LastTaskResult)
    }
}
