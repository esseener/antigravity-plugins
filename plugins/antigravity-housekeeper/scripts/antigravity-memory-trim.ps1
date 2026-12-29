[CmdletBinding()]
param(
    [ValidateRange(512, 32768)]
    [int]$ThresholdMB = 2560,
    [switch]$Force,
    [switch]$DryRun,
    [switch]$InspectOnly,
    [switch]$JsonOutput,
    [switch]$AdaptiveIdle,
    [ValidateRange(1, 60)]
    [int]$IdleMinutes = 5,
    [ValidateRange(15, 100)]
    [int]$IdleThresholdPercent = 30,
    [switch]$BackgroundUnfocused,
    [ValidateRange(30, 90)]
    [int]$BackgroundThresholdPercent = 50,
    [ValidateRange(64, 2048)]
    [int]$SelectiveProcessMinMB = 180,
    [string[]]$ProtectedProcesses = @(),
    [string[]]$ProtectedKeywords = @(),
    [string]$LogPath = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($LogPath)) {
    $scriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Path $MyInvocation.MyCommand.Path -Parent }
    $LogPath = Join-Path $scriptDir 'logs\housekeeper.log'
}

try {
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
} catch {
    # Ignore when host does not support modifying Console.OutputEncoding
}

function Write-HousekeeperLog {
    param(
        [string]$Path,
        [string]$Message
    )

    $logDir = Split-Path -Path $Path -Parent
    if ($logDir -and -not (Test-Path -LiteralPath $logDir)) {
        New-Item -ItemType Directory -Path $logDir -Force | Out-Null
    }

    $mutex = New-Object System.Threading.Mutex($false, 'Local\AntigravityHousekeeperLogMutex')
    $acquired = $false
    try {
        try {
            $acquired = $mutex.WaitOne(3000)
        } catch [System.Threading.AbandonedMutexException] {
            $acquired = $true
        }

        if (-not $acquired) {
            Write-Warning "获取日志互斥锁超时，跳过本次日志写入：$Message"
            return
        }

        if (Test-Path -LiteralPath $Path) {
            $item = Get-Item -LiteralPath $Path -ErrorAction SilentlyContinue
            if ($item -and $item.Length -ge 524288) {
                if ($Path -match '\.log$') {
                    $archivePath = $Path -replace '\.log$', '.1.log'
                } else {
                    $archivePath = "$Path.1.log"
                }
                Move-Item -LiteralPath $Path -Destination $archivePath -Force
            }
        }

        $timestamp = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
        $line = "[$timestamp] $Message"
        $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::AppendAllText($Path, $line + [Environment]::NewLine, $utf8NoBom)
    } finally {
        if ($acquired) {
            $mutex.ReleaseMutex()
        }
        $mutex.Dispose()
    }
}

if (-not ([System.Management.Automation.PSTypeName]'AntigravityHousekeeper.NativeMemoryV3').Type) {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

namespace AntigravityHousekeeper
{
    public static class NativeMemoryV3
    {
        public const uint PROCESS_QUERY_INFORMATION = 0x0400;
        public const uint PROCESS_SET_QUOTA = 0x0100;
        public const uint PROCESS_TRIM_ACCESS = PROCESS_QUERY_INFORMATION | PROCESS_SET_QUOTA;

        [StructLayout(LayoutKind.Sequential)]
        public struct LASTINPUTINFO
        {
            public uint cbSize;
            public uint dwTime;
        }

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, int dwProcessId);

        [DllImport("kernel32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool CloseHandle(IntPtr hObject);

        [DllImport("psapi.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool EmptyWorkingSet(IntPtr hProcess);

        [DllImport("kernel32.dll", EntryPoint = "QueryFullProcessImageNameW", SetLastError = true, CharSet = CharSet.Unicode)]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool QueryFullProcessImageName(IntPtr hProcess, uint dwFlags, StringBuilder lpExeName, ref uint lpdwSize);

        [DllImport("user32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll", SetLastError = true)]
        public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        public static string GetImagePath(IntPtr hProcess)
        {
            uint capacity = 1024;
            StringBuilder sb = new StringBuilder((int)capacity);
            if (QueryFullProcessImageName(hProcess, 0, sb, ref capacity))
            {
                return sb.ToString();
            }
            return null;
        }

        public static double GetIdleSeconds()
        {
            try
            {
                LASTINPUTINFO info = new LASTINPUTINFO();
                info.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
                if (!GetLastInputInfo(ref info))
                {
                    return 0.0;
                }
                uint tick = unchecked((uint)Environment.TickCount);
                uint elapsedMs = unchecked(tick - info.dwTime);
                return Math.Round(elapsedMs / 1000.0, 1);
            }
            catch
            {
                return 0.0;
            }
        }

        public static int GetForegroundPid()
        {
            try
            {
                IntPtr hwnd = GetForegroundWindow();
                if (hwnd == IntPtr.Zero) return 0;
                uint pid = 0;
                GetWindowThreadProcessId(hwnd, out pid);
                return unchecked((int)pid);
            }
            catch
            {
                return 0;
            }
        }
    }
}
'@
}

function Add-SanitizedRuleItem {
    param(
        [Parameter(Mandatory = $true)][AllowEmptyString()][string]$Candidate,
        [Parameter(Mandatory = $true)]$List,
        [Parameter(Mandatory = $true)]$Seen
    )

    if ([string]::IsNullOrWhiteSpace($Candidate) -or ($List.Count -ge 64)) {
        return
    }
    $sb = New-Object System.Text.StringBuilder
    foreach ($ch in $Candidate.ToCharArray()) {
        $code = [int]$ch
        if ($code -ge 32 -and $code -ne 127) {
            [void]$sb.Append($ch)
        }
    }
    $cleaned = $sb.ToString().Trim()
    if ([string]::IsNullOrWhiteSpace($cleaned)) { return }
    if ($cleaned.Length -gt 64) {
        $cleaned = $cleaned.Substring(0, 64).Trim()
    }
    if ([string]::IsNullOrWhiteSpace($cleaned)) { return }
    if ($Seen.Add($cleaned)) {
        [void]$List.Add($cleaned)
    }
}

function ConvertTo-SanitizedRuleList {
    param(
        [string]$EnvJson = '',
        [string[]]$RawItems = @()
    )

    $list = New-Object 'System.Collections.Generic.List[string]'
    $seen = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)

    if (-not [string]::IsNullOrWhiteSpace($EnvJson)) {
        try {
            $parsed = ConvertFrom-Json -InputObject $EnvJson -ErrorAction Stop
            if ($null -ne $parsed) {
                foreach ($item in @($parsed)) {
                    if ($null -eq $item) { continue }
                    Add-SanitizedRuleItem -Candidate ([string]$item) -List $list -Seen $seen
                    if ($list.Count -ge 64) { return ,$list }
                }
            }
        } catch {
            # Ignore malformed env JSON safely and continue with any CLI rules
        }
    }

    foreach ($raw in $RawItems) {
        if ([string]::IsNullOrWhiteSpace($raw)) { continue }
        foreach ($part in ($raw -split ',')) {
            Add-SanitizedRuleItem -Candidate $part -List $list -Seen $seen
            if ($list.Count -ge 64) { return ,$list }
        }
    }

    return ,$list
}

$cleanProtectedProcesses = ConvertTo-SanitizedRuleList -EnvJson $env:HK_PROTECTED_PROCESSES_JSON -RawItems $ProtectedProcesses
$cleanProtectedKeywords = ConvertTo-SanitizedRuleList -EnvJson $env:HK_PROTECTED_KEYWORDS_JSON -RawItems $ProtectedKeywords

$systemCriticalProcesses = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
foreach ($sysName in @('csrss', 'lsass', 'smss', 'wininit', 'services', 'dwm', 'explorer', 'svchost')) {
    [void]$systemCriticalProcesses.Add($sysName)
}

$protectedProcSet = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
foreach ($procRule in $cleanProtectedProcesses) {
    $normRule = if ($procRule.EndsWith('.exe', [System.StringComparison]::OrdinalIgnoreCase)) {
        $procRule.Substring(0, $procRule.Length - 4)
    } else {
        $procRule
    }
    if (-not [string]::IsNullOrWhiteSpace($normRule)) {
        [void]$protectedProcSet.Add($normRule)
    }
}

$directWhitelist = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
foreach ($name in @(
    'Antigravity',
    'language_server',
    'language_server_windows_x64',
    'agy',
    'magpie',
    'magpie-bun'
)) {
    [void]$directWhitelist.Add($name)
}

$webviewRootNames = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
foreach ($name in @('Antigravity', 'magpie', 'magpie-bun')) {
    [void]$webviewRootNames.Add($name)
}

$activeGentleChildNames = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
foreach ($name in @('msedgewebview2', 'magpie', 'magpie-bun', 'agy')) {
    [void]$activeGentleChildNames.Add($name)
}

$focusWindowNames = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
foreach ($name in @('Antigravity', 'magpie', 'msedgewebview2')) {
    [void]$focusWindowNames.Add($name)
}

function Test-IsSystemCriticalProcess {
    param(
        [string]$Name = '',
        [string]$ImagePath = ''
    )

    if (-not [string]::IsNullOrWhiteSpace($Name)) {
        $base = if ($Name.EndsWith('.exe', [System.StringComparison]::OrdinalIgnoreCase)) {
            $Name.Substring(0, $Name.Length - 4)
        } else {
            $Name
        }
        if ($systemCriticalProcesses.Contains($base) -or $systemCriticalProcesses.Contains($Name)) {
            return $true
        }
    }

    if (-not [string]::IsNullOrWhiteSpace($ImagePath)) {
        try {
            $imgBase = [System.IO.Path]::GetFileNameWithoutExtension($ImagePath)
            if (-not [string]::IsNullOrWhiteSpace($imgBase) -and $systemCriticalProcesses.Contains($imgBase)) {
                return $true
            }
        } catch {
            # Ignore invalid path chars
        }
    }

    return $false
}

function Test-IsProtectedProcess {
    param(
        [string]$Name = '',
        [string]$PathOrCmd = '',
        [string]$ImagePath = ''
    )

    if ($protectedProcSet.Count -gt 0) {
        if (-not [string]::IsNullOrWhiteSpace($Name)) {
            $base = if ($Name.EndsWith('.exe', [System.StringComparison]::OrdinalIgnoreCase)) {
                $Name.Substring(0, $Name.Length - 4)
            } else {
                $Name
            }
            if ($protectedProcSet.Contains($base) -or $protectedProcSet.Contains($Name)) {
                return $true
            }
        }
        if (-not [string]::IsNullOrWhiteSpace($ImagePath)) {
            try {
                $imgBase = [System.IO.Path]::GetFileNameWithoutExtension($ImagePath)
                if (-not [string]::IsNullOrWhiteSpace($imgBase) -and $protectedProcSet.Contains($imgBase)) {
                    return $true
                }
            } catch {
                # Ignore invalid path chars
            }
        }
    }

    # Strictly literal OrdinalIgnoreCase substring match (no regex to prevent ReDoS/injection)
    foreach ($kw in $cleanProtectedKeywords) {
        if ([string]::IsNullOrEmpty($kw)) { continue }
        if (-not [string]::IsNullOrEmpty($Name) -and ($Name.IndexOf($kw, [System.StringComparison]::OrdinalIgnoreCase) -ge 0)) {
            return $true
        }
        if (-not [string]::IsNullOrEmpty($PathOrCmd) -and ($PathOrCmd.IndexOf($kw, [System.StringComparison]::OrdinalIgnoreCase) -ge 0)) {
            return $true
        }
        if (-not [string]::IsNullOrEmpty($ImagePath) -and ($ImagePath.IndexOf($kw, [System.StringComparison]::OrdinalIgnoreCase) -ge 0)) {
            return $true
        }
    }

    return $false
}

function Get-SystemMemoryMetrics {
    try {
        $os = Get-CimInstance -ClassName Win32_OperatingSystem -Property TotalVisibleMemorySize, FreePhysicalMemory -ErrorAction SilentlyContinue
        if ($null -eq $os) {
            return [pscustomobject]@{ UsedPct = 0; FreeGB = 0.0; TotalGB = 0.0 }
        }
        $totalKB = [double]$os.TotalVisibleMemorySize
        $freeKB = [double]$os.FreePhysicalMemory
        if ($totalKB -le 0) {
            return [pscustomobject]@{ UsedPct = 0; FreeGB = 0.0; TotalGB = 0.0 }
        }
        $usedPct = [int][Math]::Min(100, [Math]::Max(0, [Math]::Round((($totalKB - $freeKB) / $totalKB) * 100)))
        return [pscustomobject]@{
            UsedPct = $usedPct
            FreeGB  = [Math]::Round(($freeKB / 1048576.0), 2)
            TotalGB = [Math]::Round(($totalKB / 1048576.0), 2)
        }
    } catch {
        return [pscustomobject]@{ UsedPct = 0; FreeGB = 0.0; TotalGB = 0.0 }
    }
}

function Get-WhitelistSnapshot {
    $allProcs = @(Get-CimInstance -ClassName Win32_Process -Property ProcessId, ParentProcessId, Name, CommandLine, WorkingSetSize, CreationDate -ErrorAction SilentlyContinue)

    $procById = @{}
    $childrenByParent = @{}
    $matched = New-Object 'System.Collections.Generic.List[object]'
    $seenPids = New-Object 'System.Collections.Generic.HashSet[int]'
    $bfsQueue = New-Object 'System.Collections.Generic.Queue[int]'
    $queuedParents = New-Object 'System.Collections.Generic.HashSet[int]'
    $protectedPids = New-Object 'System.Collections.Generic.HashSet[int]'

    foreach ($p in $allProcs) {
        if (-not $p.Name) { continue }
        $procId = [int]$p.ProcessId
        $cmdLine = if ($p.CommandLine) { [string]$p.CommandLine } else { '' }

        if (Test-IsSystemCriticalProcess -Name $p.Name) {
            continue
        }
        if (Test-IsProtectedProcess -Name $p.Name -PathOrCmd $cmdLine) {
            [void]$protectedPids.Add($procId)
            continue
        }

        $parentId = [int]$p.ParentProcessId
        $procById[$procId] = $p

        if (-not $childrenByParent.ContainsKey($parentId)) {
            $childrenByParent[$parentId] = New-Object 'System.Collections.Generic.List[object]'
        }
        [void]$childrenByParent[$parentId].Add($p)

        $baseName = ($p.Name -replace '\.exe$', '')
        if ($directWhitelist.Contains($baseName)) {
            if ($seenPids.Add($procId)) {
                [void]$matched.Add([pscustomobject]@{
                    ProcessId       = $procId
                    ParentProcessId = $parentId
                    Name            = $p.Name
                    BaseName        = $baseName
                    CommandLine     = $cmdLine
                    IsWebView2      = $false
                    WorkingSetBytes = [double]$p.WorkingSetSize
                })
            }
            if ($webviewRootNames.Contains($baseName) -and $queuedParents.Add($procId)) {
                $bfsQueue.Enqueue($procId)
            }
        }
    }

    # BFS fixed-point expansion to cover nested msedgewebview2 renderer/GPU child & grandchild processes
    while ($bfsQueue.Count -gt 0) {
        $currParentId = $bfsQueue.Dequeue()
        if (-not $childrenByParent.ContainsKey($currParentId)) { continue }
        $parentProc = $procById[$currParentId]

        foreach ($child in $childrenByParent[$currParentId]) {
            if (-not $child.Name) { continue }
            $childId = [int]$child.ProcessId
            $childCmd = if ($child.CommandLine) { [string]$child.CommandLine } else { '' }

            if (Test-IsSystemCriticalProcess -Name $child.Name) {
                continue
            }
            if (Test-IsProtectedProcess -Name $child.Name -PathOrCmd $childCmd) {
                [void]$protectedPids.Add($childId)
                continue
            }

            $childBase = ($child.Name -replace '\.exe$', '')
            if (-not $childBase.Equals('msedgewebview2', [System.StringComparison]::OrdinalIgnoreCase)) {
                continue
            }

            # CreationDate check prevents false match on recycled PIDs
            if (($null -ne $child.CreationDate) -and ($null -ne $parentProc.CreationDate)) {
                if ($child.CreationDate -lt $parentProc.CreationDate) {
                    continue
                }
            }

            if ($seenPids.Add($childId)) {
                [void]$matched.Add([pscustomobject]@{
                    ProcessId       = $childId
                    ParentProcessId = $currParentId
                    Name            = $child.Name
                    BaseName        = $childBase
                    CommandLine     = $childCmd
                    IsWebView2      = $true
                    WorkingSetBytes = [double]$child.WorkingSetSize
                })
            }
            if ($queuedParents.Add($childId)) {
                $bfsQueue.Enqueue($childId)
            }
        }
    }

    return [pscustomobject]@{
        Targets        = $matched
        ProtectedCount = $protectedPids.Count
    }
}

function Get-TopProcessGroups {
    param([Parameter(Mandatory = $false)][AllowEmptyCollection()][object[]]$Items = @())

    $groups = @{}
    foreach ($item in $Items) {
        if ($null -eq $item) { continue }
        $key = [string]$item.BaseName
        if ([string]::IsNullOrWhiteSpace($key)) { continue }
        $normKey = $key.ToLowerInvariant()
        if (-not $groups.ContainsKey($normKey)) {
            $groups[$normKey] = @{
                Name  = $key
                Count = 0
                Bytes = 0.0
            }
        }
        $groups[$normKey].Count++
        $groups[$normKey].Bytes += [double]$item.WorkingSetBytes
    }

    $sorted = @($groups.Values | Sort-Object -Property { [double]$_.Bytes } -Descending | Select-Object -First 6)
    $list = New-Object 'System.Collections.Generic.List[object]'
    foreach ($g in $sorted) {
        [void]$list.Add([pscustomobject]@{
            name     = [string]$g.Name
            count    = [int]$g.Count
            memoryMB = [math]::Round(([double]$g.Bytes / 1MB), 2)
        })
    }
    return ,[object[]]@($list.ToArray())
}

function Invoke-VerifiedTrim {
    param(
        [Parameter(Mandatory = $true)]$Target,
        [Parameter(Mandatory = $true)]$WhitelistSet
    )

    $targetCmd = if ($Target.PSObject.Properties['CommandLine'] -and $Target.CommandLine) { [string]$Target.CommandLine } else { '' }
    if ((Test-IsSystemCriticalProcess -Name $Target.Name) -or (Test-IsProtectedProcess -Name $Target.Name -PathOrCmd $targetCmd)) {
        return $false
    }

    $hProc = [AntigravityHousekeeper.NativeMemoryV3]::OpenProcess(
        [AntigravityHousekeeper.NativeMemoryV3]::PROCESS_TRIM_ACCESS,
        $false,
        [int]$Target.ProcessId
    )
    if ($hProc -eq [IntPtr]::Zero) {
        return $false
    }
    try {
        $imagePath = [AntigravityHousekeeper.NativeMemoryV3]::GetImagePath($hProc)
        if ([string]::IsNullOrEmpty($imagePath)) {
            return $false
        }
        if ((Test-IsSystemCriticalProcess -Name $Target.Name -ImagePath $imagePath) -or (Test-IsProtectedProcess -Name $Target.Name -PathOrCmd $targetCmd -ImagePath $imagePath)) {
            return $false
        }
        $imageBaseName = [System.IO.Path]::GetFileNameWithoutExtension($imagePath)
        $imageValid = if ($Target.IsWebView2) {
            $imageBaseName.Equals('msedgewebview2', [System.StringComparison]::OrdinalIgnoreCase)
        } else {
            $WhitelistSet.Contains($imageBaseName)
        }
        if (-not $imageValid) {
            return $false
        }
        return [AntigravityHousekeeper.NativeMemoryV3]::EmptyWorkingSet($hProc)
    } finally {
        [void][AntigravityHousekeeper.NativeMemoryV3]::CloseHandle($hProc)
    }
}

function Write-TrimOutput {
    param(
        [string]$Action,
        [double]$BeforeMB,
        [double]$AfterMB,
        [double]$ReclaimedMB,
        [int]$Count,
        [int]$Trimmed,
        [int]$Failed,
        [double]$IdleSeconds,
        [bool]$IsIdle,
        [bool]$IsAppFocused,
        [int]$SystemMemUsedPct,
        [double]$SystemFreeGB,
        [double]$SystemTotalGB,
        [bool]$SystemPressureBoost,
        [string]$Mode,
        [double]$EffectiveThresholdMB,
        [int]$SkippedForeground,
        [bool]$ProtectedSafe,
        [int]$ProtectedCount,
        [object[]]$TopProcesses,
        [string]$TextMessage
    )

    if ($JsonOutput.IsPresent) {
        $payload = [pscustomobject]@{
            action               = $Action
            beforeMB             = $BeforeMB
            afterMB              = $AfterMB
            reclaimedMB          = $ReclaimedMB
            count                = $Count
            trimmed              = $Trimmed
            failed               = $Failed
            idleSeconds          = $IdleSeconds
            isIdle               = $IsIdle
            isAppFocused         = $IsAppFocused
            systemMemUsedPct     = $SystemMemUsedPct
            systemFreeGB         = $SystemFreeGB
            systemTotalGB        = $SystemTotalGB
            systemPressureBoost  = $SystemPressureBoost
            mode                 = $Mode
            effectiveThresholdMB = $EffectiveThresholdMB
            skippedForeground    = $SkippedForeground
            protectedSafe        = $ProtectedSafe
            protectedCount       = $ProtectedCount
            topProcesses         = [object[]]@($TopProcesses)
        }
        Write-Output ($payload | ConvertTo-Json -Depth 5 -Compress)
    } else {
        Write-Output $TextMessage
    }
}

$idleSeconds = [AntigravityHousekeeper.NativeMemoryV3]::GetIdleSeconds()
$foregroundPid = [AntigravityHousekeeper.NativeMemoryV3]::GetForegroundPid()
$isIdle = ($idleSeconds -ge ($IdleMinutes * 60))
$sysMem = Get-SystemMemoryMetrics

$snapshot = Get-WhitelistSnapshot
$targets = @($snapshot.Targets.ToArray())
$protectedCount = [int]$snapshot.ProtectedCount
$protectedSafe = $true
$isAppFocused = $false

foreach ($t in $targets) {
    if ((Test-IsSystemCriticalProcess -Name $t.Name) -or (Test-IsProtectedProcess -Name $t.Name -PathOrCmd $t.CommandLine)) {
        $protectedSafe = $false
    }
    if (($foregroundPid -gt 0) -and ($t.ProcessId -eq $foregroundPid) -and $focusWindowNames.Contains($t.BaseName)) {
        $isAppFocused = $true
    }
}

$mode = 'active_gentle'
$effectiveThresholdMB = [double]$ThresholdMB
$systemPressureBoost = $false

if ($Force.IsPresent) {
    $mode = 'manual_full'
    $effectiveThresholdMB = [double]$ThresholdMB
} elseif ($AdaptiveIdle.IsPresent -and $isIdle) {
    $mode = 'idle_deep'
    $effectiveThresholdMB = [double][Math]::Max(512, [Math]::Round($ThresholdMB * $IdleThresholdPercent / 100))
} elseif ($AdaptiveIdle.IsPresent -and $BackgroundUnfocused.IsPresent -and (-not $isAppFocused)) {
    $mode = 'bg_unfocused'
    $effectiveThresholdMB = [double][Math]::Max(512, [Math]::Round($ThresholdMB * $BackgroundThresholdPercent / 100))
} else {
    $mode = 'active_gentle'
    $effectiveThresholdMB = [double]$ThresholdMB
    if ($sysMem.UsedPct -ge 82) {
        $boosted = [double][Math]::Max(1024, [Math]::Round($ThresholdMB * 0.75))
        if ($boosted -lt $effectiveThresholdMB) {
            $effectiveThresholdMB = $boosted
            $systemPressureBoost = $true
        }
    }
}

$count = $targets.Count
$beforeBytes = 0.0
foreach ($t in $targets) {
    $beforeBytes += $t.WorkingSetBytes
}
$beforeMB = [math]::Round(($beforeBytes / 1MB), 2)
$topBefore = Get-TopProcessGroups -Items $targets

if ($InspectOnly.IsPresent) {
    $text = ("实时快照：白名单进程 {0} 个，总工作集 {1:N2} MB，模式={2}（阈值 {3} MB），前台聚焦={4}，系统内存={5}%，业务进程隔离={6}（保护 {7} 个）。" -f $count, $beforeMB, $mode, $effectiveThresholdMB, $isAppFocused, $sysMem.UsedPct, $(if ($protectedSafe) { '安全' } else { '异常' }), $protectedCount)
    Write-TrimOutput -Action 'INSPECT' -BeforeMB $beforeMB -AfterMB $beforeMB -ReclaimedMB 0 -Count $count -Trimmed 0 -Failed 0 -IdleSeconds $idleSeconds -IsIdle $isIdle -IsAppFocused $isAppFocused -SystemMemUsedPct $sysMem.UsedPct -SystemFreeGB $sysMem.FreeGB -SystemTotalGB $sysMem.TotalGB -SystemPressureBoost $systemPressureBoost -Mode $mode -EffectiveThresholdMB $effectiveThresholdMB -SkippedForeground 0 -ProtectedSafe $protectedSafe -ProtectedCount $protectedCount -TopProcesses $topBefore -TextMessage $text
    exit 0
}

if (($beforeMB -lt $effectiveThresholdMB) -and (-not $Force.IsPresent)) {
    $msg = "[MemoryTrim] SKIP Mode=$mode BeforeMB=$beforeMB EffectiveThresholdMB=$effectiveThresholdMB IdleSec=$idleSeconds Focused=$isAppFocused SysMemPct=$($sysMem.UsedPct) Count=$count ProtectedCount=$protectedCount DryRun=$($DryRun.IsPresent)"
    Write-HousekeeperLog -Path $LogPath -Message $msg
    $text = ("跳过修剪：当前白名单进程内存 {0:N2} MB，低于{1}阈值 {2} MB（进程数：{3}）。" -f $beforeMB, $mode, $effectiveThresholdMB, $count)
    Write-TrimOutput -Action 'SKIP' -BeforeMB $beforeMB -AfterMB $beforeMB -ReclaimedMB 0 -Count $count -Trimmed 0 -Failed 0 -IdleSeconds $idleSeconds -IsIdle $isIdle -IsAppFocused $isAppFocused -SystemMemUsedPct $sysMem.UsedPct -SystemFreeGB $sysMem.FreeGB -SystemTotalGB $sysMem.TotalGB -SystemPressureBoost $systemPressureBoost -Mode $mode -EffectiveThresholdMB $effectiveThresholdMB -SkippedForeground 0 -ProtectedSafe $protectedSafe -ProtectedCount $protectedCount -TopProcesses $topBefore -TextMessage $text
    exit 0
}

if ($DryRun.IsPresent) {
    $msg = "[MemoryTrim] DRYRUN Mode=$mode BeforeMB=$beforeMB EffectiveThresholdMB=$effectiveThresholdMB IdleSec=$idleSeconds Focused=$isAppFocused SysMemPct=$($sysMem.UsedPct) Count=$count ProtectedCount=$protectedCount Force=$($Force.IsPresent)"
    Write-HousekeeperLog -Path $LogPath -Message $msg
    $text = ("[演练模式] 将以 {0} 模式修剪 {1} 个白名单进程，当前总工作集：{2:N2} MB（阈值：{3} MB）。" -f $mode, $count, $beforeMB, $effectiveThresholdMB)
    Write-TrimOutput -Action 'DRYRUN' -BeforeMB $beforeMB -AfterMB $beforeMB -ReclaimedMB 0 -Count $count -Trimmed 0 -Failed 0 -IdleSeconds $idleSeconds -IsIdle $isIdle -IsAppFocused $isAppFocused -SystemMemUsedPct $sysMem.UsedPct -SystemFreeGB $sysMem.FreeGB -SystemTotalGB $sysMem.TotalGB -SystemPressureBoost $systemPressureBoost -Mode $mode -EffectiveThresholdMB $effectiveThresholdMB -SkippedForeground 0 -ProtectedSafe $protectedSafe -ProtectedCount $protectedCount -TopProcesses $topBefore -TextMessage $text
    exit 0
}

$skippedForeground = 0
$trimCandidates = New-Object 'System.Collections.Generic.List[object]'
$targetByPid = @{}
$allWhitelistPidSet = New-Object 'System.Collections.Generic.HashSet[int]'
$baseNameByPid = @{}

foreach ($t in $targets) {
    $pidVal = [int]$t.ProcessId
    [void]$allWhitelistPidSet.Add($pidVal)
    $targetByPid[$pidVal] = $t
    $baseNameByPid[$pidVal] = [string]$t.BaseName
}

if (($mode -eq 'manual_full') -or ($mode -eq 'idle_deep') -or ($mode -eq 'bg_unfocused')) {
    foreach ($t in $targets) {
        [void]$trimCandidates.Add($t)
    }
} else {
    $minBytes = [double]($SelectiveProcessMinMB * 1MB)
    $fgProtectBytes = [double](800 * 1MB)
    $nonForegroundFallback = New-Object 'System.Collections.Generic.List[object]'

    foreach ($t in $targets) {
        if (($t.ProcessId -eq $foregroundPid) -and ($t.WorkingSetBytes -lt $fgProtectBytes)) {
            $skippedForeground++
            continue
        }
        [void]$nonForegroundFallback.Add($t)
        if ($activeGentleChildNames.Contains($t.BaseName) -or ($t.WorkingSetBytes -ge $minBytes)) {
            [void]$trimCandidates.Add($t)
        }
    }

    if ($trimCandidates.Count -eq 0 -and $nonForegroundFallback.Count -gt 0) {
        foreach ($fb in $nonForegroundFallback) {
            [void]$trimCandidates.Add($fb)
        }
    }
}

$trimmedCount = 0
$failedCount = 0

foreach ($t in $trimCandidates) {
    if (Invoke-VerifiedTrim -Target $t -WhitelistSet $directWhitelist) {
        $trimmedCount++
    } else {
        $failedCount++
    }
}

if ($mode -eq 'idle_deep') {
    # Double-pass squeeze when user is idle: re-trim stubborn >200 MB renderer pages after 800ms settle
    Start-Sleep -Milliseconds 800
    $pass2Procs = @(Get-CimInstance -ClassName Win32_Process -Property ProcessId, Name, CommandLine, WorkingSetSize -ErrorAction SilentlyContinue)
    $secondPassThreshold = [double](200 * 1MB)
    foreach ($p2 in $pass2Procs) {
        if (-not $p2.Name) { continue }
        $cmd2 = if ($p2.CommandLine) { [string]$p2.CommandLine } else { '' }
        if ((Test-IsSystemCriticalProcess -Name $p2.Name) -or (Test-IsProtectedProcess -Name $p2.Name -PathOrCmd $cmd2)) {
            continue
        }
        $pid2 = [int]$p2.ProcessId
        if ($allWhitelistPidSet.Contains($pid2) -and ([double]$p2.WorkingSetSize -gt $secondPassThreshold)) {
            $t2 = $targetByPid[$pid2]
            if ($null -ne $t2) {
                [void](Invoke-VerifiedTrim -Target $t2 -WhitelistSet $directWhitelist)
            }
        }
    }
    Start-Sleep -Milliseconds 400
} else {
    Start-Sleep -Milliseconds 500
}

$afterBytes = 0.0
$afterList = New-Object 'System.Collections.Generic.List[object]'
if ($allWhitelistPidSet.Count -gt 0) {
    $afterProcs = @(Get-CimInstance -ClassName Win32_Process -Property ProcessId, Name, CommandLine, WorkingSetSize -ErrorAction SilentlyContinue)
    foreach ($ap in $afterProcs) {
        if (-not $ap.Name) { continue }
        $apCmd = if ($ap.CommandLine) { [string]$ap.CommandLine } else { '' }
        if ((Test-IsSystemCriticalProcess -Name $ap.Name) -or (Test-IsProtectedProcess -Name $ap.Name -PathOrCmd $apCmd)) {
            continue
        }
        $pidVal = [int]$ap.ProcessId
        if ($allWhitelistPidSet.Contains($pidVal)) {
            $ws = [double]$ap.WorkingSetSize
            $afterBytes += $ws
            [void]$afterList.Add([pscustomobject]@{
                BaseName        = if ($baseNameByPid.ContainsKey($pidVal)) { $baseNameByPid[$pidVal] } else { ($ap.Name -replace '\.exe$', '') }
                WorkingSetBytes = $ws
            })
        }
    }
}

$afterMB = [math]::Round(($afterBytes / 1MB), 2)
$reclaimedMB = [math]::Round(($beforeMB - $afterMB), 2)
$topAfter = if ($afterList.Count -gt 0) { Get-TopProcessGroups -Items @($afterList.ToArray()) } else { $topBefore }

$logMsg = "[MemoryTrim] TRIM Mode=$mode BeforeMB=$beforeMB AfterMB=$afterMB ReclaimedMB=$reclaimedMB EffectiveThresholdMB=$effectiveThresholdMB IdleSec=$idleSeconds Focused=$isAppFocused SysMemPct=$($sysMem.UsedPct) PressureBoost=$systemPressureBoost Count=$count ProtectedCount=$protectedCount Candidates=$($trimCandidates.Count) Trimmed=$trimmedCount Failed=$failedCount SkippedFg=$skippedForeground Force=$($Force.IsPresent)"
Write-HousekeeperLog -Path $LogPath -Message $logMsg
$textOut = ("内存修剪完成（{0}）：修剪 {1}/{2} 个进程，修剪前={3:N2} MB，修剪后={4:N2} MB，释放={5:N2} MB。" -f $mode, $trimmedCount, $count, $beforeMB, $afterMB, $reclaimedMB)
Write-TrimOutput -Action 'TRIM' -BeforeMB $beforeMB -AfterMB $afterMB -ReclaimedMB $reclaimedMB -Count $count -Trimmed $trimmedCount -Failed $failedCount -IdleSeconds $idleSeconds -IsIdle $isIdle -IsAppFocused $isAppFocused -SystemMemUsedPct $sysMem.UsedPct -SystemFreeGB $sysMem.FreeGB -SystemTotalGB $sysMem.TotalGB -SystemPressureBoost $systemPressureBoost -Mode $mode -EffectiveThresholdMB $effectiveThresholdMB -SkippedForeground $skippedForeground -ProtectedSafe $protectedSafe -ProtectedCount $protectedCount -TopProcesses $topAfter -TextMessage $textOut
exit 0
