[CmdletBinding()]
param(
    [ValidateRange(1, 3650)]
    [int]$RetentionDays = 14,
    [switch]$DryRun,
    [switch]$InspectOnly,
    [switch]$JsonOutput,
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

function Test-IsReparsePoint {
    param([Parameter(Mandatory = $true)][System.IO.FileSystemInfo]$Item)
    return (([int]$Item.Attributes -band [int][System.IO.FileAttributes]::ReparsePoint) -ne 0)
}

function Test-IsSubPath {
    param(
        [Parameter(Mandatory = $true)][string]$CandidatePath,
        [Parameter(Mandatory = $true)][string]$AllowedRoot
    )
    $normRoot = [System.IO.Path]::GetFullPath($AllowedRoot).TrimEnd('\') + '\'
    $normCand = [System.IO.Path]::GetFullPath($CandidatePath)
    return $normCand.StartsWith($normRoot, [System.StringComparison]::OrdinalIgnoreCase)
}

function Get-SafeConversationLatestWrite {
    param([Parameter(Mandatory = $true)][System.IO.DirectoryInfo]$ConvDir)

    $latest = $ConvDir.LastWriteTime
    $hasFiles = $false
    $maxFileTime = [DateTime]::MinValue
    $stack = New-Object 'System.Collections.Generic.Stack[System.IO.DirectoryInfo]'
    $stack.Push($ConvDir)

    try {
        while ($stack.Count -gt 0) {
            $curr = $stack.Pop()
            if (Test-IsReparsePoint -Item $curr) {
                continue
            }

            $entries = $curr.GetFileSystemInfos()
            foreach ($entry in $entries) {
                if (Test-IsReparsePoint -Item $entry) {
                    continue
                }
                if (-not (Test-IsSubPath -CandidatePath $entry.FullName -AllowedRoot $ConvDir.FullName)) {
                    continue
                }
                if ($entry -is [System.IO.DirectoryInfo]) {
                    $stack.Push($entry)
                } elseif ($entry -is [System.IO.FileInfo]) {
                    $hasFiles = $true
                    if ($entry.LastWriteTime -gt $maxFileTime) {
                        $maxFileTime = $entry.LastWriteTime
                    }
                }
            }
        }
    } catch {
        # Conservatively skip entire conversation if enumeration hits permission or IO errors
        return [pscustomobject]@{
            Success     = $false
            LatestWrite = $latest
        }
    }

    if ($hasFiles) {
        $latest = $maxFileTime
    }

    return [pscustomobject]@{
        Success     = $true
        LatestWrite = $latest
    }
}

function Collect-SafeEntries {
    param(
        [Parameter(Mandatory = $true)][System.IO.DirectoryInfo]$SubRoot,
        [ref]$ReparseSkippedCount
    )

    $files = New-Object 'System.Collections.Generic.List[System.IO.FileInfo]'
    $dirs = New-Object 'System.Collections.Generic.List[System.IO.DirectoryInfo]'
    $stack = New-Object 'System.Collections.Generic.Stack[System.IO.DirectoryInfo]'
    $stack.Push($SubRoot)

    while ($stack.Count -gt 0) {
        $curr = $stack.Pop()
        if (Test-IsReparsePoint -Item $curr) {
            $ReparseSkippedCount.Value++
            continue
        }

        try {
            $entries = $curr.GetFileSystemInfos()
        } catch {
            continue
        }

        foreach ($entry in $entries) {
            if (Test-IsReparsePoint -Item $entry) {
                $ReparseSkippedCount.Value++
                continue
            }
            if (-not (Test-IsSubPath -CandidatePath $entry.FullName -AllowedRoot $SubRoot.FullName)) {
                $ReparseSkippedCount.Value++
                continue
            }
            if ($entry -is [System.IO.DirectoryInfo]) {
                [void]$dirs.Add($entry)
                $stack.Push($entry)
            } elseif ($entry -is [System.IO.FileInfo]) {
                [void]$files.Add($entry)
            }
        }
    }

    return [pscustomobject]@{
        Files = $files
        Dirs  = $dirs
    }
}

function Get-SafeDirectoryBytes {
    param(
        [Parameter(Mandatory = $true)][string]$RootPath,
        [switch]$Recursive
    )

    $totalBytes = [int64]0
    if (-not (Test-Path -LiteralPath $RootPath -PathType Container)) {
        return $totalBytes
    }

    $rootInfo = Get-Item -LiteralPath $RootPath -Force -ErrorAction SilentlyContinue
    if ((-not $rootInfo) -or (Test-IsReparsePoint -Item $rootInfo)) {
        return $totalBytes
    }

    if (-not $Recursive.IsPresent) {
        try {
            foreach ($entry in $rootInfo.GetFileSystemInfos()) {
                if (Test-IsReparsePoint -Item $entry) { continue }
                if (-not (Test-IsSubPath -CandidatePath $entry.FullName -AllowedRoot $rootInfo.FullName)) { continue }
                if ($entry -is [System.IO.FileInfo]) {
                    $totalBytes += [int64]$entry.Length
                }
            }
        } catch {
            # Ignore inaccessible files
        }
        return $totalBytes
    }

    $stack = New-Object 'System.Collections.Generic.Stack[System.IO.DirectoryInfo]'
    $stack.Push($rootInfo)
    while ($stack.Count -gt 0) {
        $curr = $stack.Pop()
        if (Test-IsReparsePoint -Item $curr) { continue }
        try {
            $entries = $curr.GetFileSystemInfos()
        } catch {
            continue
        }
        foreach ($entry in $entries) {
            if (Test-IsReparsePoint -Item $entry) { continue }
            if (-not (Test-IsSubPath -CandidatePath $entry.FullName -AllowedRoot $rootInfo.FullName)) { continue }
            if ($entry -is [System.IO.DirectoryInfo]) {
                $stack.Push($entry)
            } elseif ($entry -is [System.IO.FileInfo]) {
                $totalBytes += [int64]$entry.Length
            }
        }
    }

    return $totalBytes
}

function Write-DiskOutput {
    param(
        [string]$Action,
        [int]$Retention,
        [int]$EligibleConv,
        [int]$Files,
        [int]$CacheFiles,
        [double]$FreedMB,
        [int]$Skipped,
        [int]$ReparseSkipped,
        [double]$BrainTotalMB,
        [double]$CacheTotalMB,
        [string]$TextMessage
    )

    if ($JsonOutput.IsPresent) {
        $payload = [pscustomobject]@{
            action         = $Action
            retentionDays  = $Retention
            eligibleConv   = $EligibleConv
            files          = $Files
            cacheFiles     = $CacheFiles
            freedMB        = $FreedMB
            skipped        = $Skipped
            reparseSkipped = $ReparseSkipped
            brainTotalMB   = $BrainTotalMB
            cacheTotalMB   = $CacheTotalMB
        }
        Write-Output ($payload | ConvertTo-Json -Depth 4 -Compress)
    } else {
        Write-Output $TextMessage
    }
}

$brainRoot = Join-Path $env:USERPROFILE '.gemini\antigravity\brain'
$cacheRoot = Join-Path $env:APPDATA 'Antigravity\Cache\Cache_Data'

if ($InspectOnly.IsPresent) {
    $brainTotalMB = [math]::Round(((Get-SafeDirectoryBytes -RootPath $brainRoot -Recursive) / 1MB), 2)
    $cacheTotalMB = [math]::Round(((Get-SafeDirectoryBytes -RootPath $cacheRoot) / 1MB), 2)
    $text = ("磁盘占用快照：脑区={0:N2} MB，应用缓存={1:N2} MB。" -f $brainTotalMB, $cacheTotalMB)
    Write-DiskOutput -Action 'INSPECT' -Retention $RetentionDays -EligibleConv 0 -Files 0 -CacheFiles 0 -FreedMB 0 -Skipped 0 -ReparseSkipped 0 -BrainTotalMB $brainTotalMB -CacheTotalMB $cacheTotalMB -TextMessage $text
    exit 0
}

$cutoff = (Get-Date).AddDays(-$RetentionDays)

$disposableSubDirs = @(
    'scratch',
    (Join-Path '.system_generated' 'logs'),
    (Join-Path '.system_generated' 'steps'),
    (Join-Path '.system_generated' 'tasks'),
    (Join-Path '.system_generated' 'messages'),
    'browser_sandbox',
    '.tempmediaStorage'
)

$eligibleConvCount = 0
$cleanedFileCount = 0
$cleanedBytes = [int64]0
$skippedCount = 0
$reparseSkipped = 0

if (Test-Path -LiteralPath $brainRoot -PathType Container) {
    $brainRootInfo = Get-Item -LiteralPath $brainRoot -Force -ErrorAction SilentlyContinue
    if ($brainRootInfo -and -not (Test-IsReparsePoint -Item $brainRootInfo)) {
        $convDirs = @(Get-ChildItem -LiteralPath $brainRootInfo.FullName -Directory -Force -ErrorAction SilentlyContinue)
        foreach ($conv in $convDirs) {
            if ((Test-IsReparsePoint -Item $conv) -or (-not (Test-IsSubPath -CandidatePath $conv.FullName -AllowedRoot $brainRootInfo.FullName))) {
                $reparseSkipped++
                continue
            }

            $scanResult = Get-SafeConversationLatestWrite -ConvDir $conv
            if (-not $scanResult.Success) {
                $skippedCount++
                continue
            }
            if ($scanResult.LatestWrite -ge $cutoff) {
                continue
            }

            $eligibleConvCount++

            $sysGenPath = Join-Path $conv.FullName '.system_generated'
            $sysGenSafe = $true
            if (Test-Path -LiteralPath $sysGenPath -PathType Container) {
                $sysGenInfo = Get-Item -LiteralPath $sysGenPath -Force -ErrorAction SilentlyContinue
                if ((-not $sysGenInfo) -or (Test-IsReparsePoint -Item $sysGenInfo) -or (-not (Test-IsSubPath -CandidatePath $sysGenInfo.FullName -AllowedRoot $conv.FullName))) {
                    $sysGenSafe = $false
                    $reparseSkipped++
                }
            }

            foreach ($relSub in $disposableSubDirs) {
                if ($relSub.StartsWith('.system_generated', [System.StringComparison]::OrdinalIgnoreCase) -and (-not $sysGenSafe)) {
                    continue
                }

                $subPath = Join-Path $conv.FullName $relSub
                if (-not (Test-Path -LiteralPath $subPath -PathType Container)) {
                    continue
                }

                $subInfo = Get-Item -LiteralPath $subPath -Force -ErrorAction SilentlyContinue
                if ((-not $subInfo) -or (Test-IsReparsePoint -Item $subInfo) -or (-not (Test-IsSubPath -CandidatePath $subInfo.FullName -AllowedRoot $conv.FullName))) {
                    $reparseSkipped++
                    continue
                }

                $collected = Collect-SafeEntries -SubRoot $subInfo -ReparseSkippedCount ([ref]$reparseSkipped)
                foreach ($f in $collected.Files) {
                    if ((Test-IsReparsePoint -Item $f) -or (-not (Test-IsSubPath -CandidatePath $f.FullName -AllowedRoot $subInfo.FullName))) {
                        $reparseSkipped++
                        continue
                    }
                    $fileLen = [int64]$f.Length
                    if ($DryRun.IsPresent) {
                        $cleanedFileCount++
                        $cleanedBytes += $fileLen
                    } else {
                        try {
                            Remove-Item -LiteralPath $f.FullName -Force -ErrorAction Stop
                            $cleanedFileCount++
                            $cleanedBytes += $fileLen
                        } catch {
                            $skippedCount++
                        }
                    }
                }

                if (-not $DryRun.IsPresent) {
                    $sortedDirs = @($collected.Dirs | Sort-Object { $_.FullName.Length } -Descending)
                    foreach ($d in $sortedDirs) {
                        try {
                            $freshDir = Get-Item -LiteralPath $d.FullName -Force -ErrorAction Stop
                            if ((Test-IsReparsePoint -Item $freshDir) -or (-not (Test-IsSubPath -CandidatePath $freshDir.FullName -AllowedRoot $subInfo.FullName))) {
                                $reparseSkipped++
                                continue
                            }
                            $remaining = @(Get-ChildItem -LiteralPath $freshDir.FullName -Force -ErrorAction Stop)
                            if ($remaining.Count -eq 0) {
                                Remove-Item -LiteralPath $freshDir.FullName -Force -ErrorAction Stop
                            }
                        } catch {
                            # Ignore locked, non-empty, or inaccessible dirs
                        }
                    }
                }
            }
        }
    } elseif ($brainRootInfo -and (Test-IsReparsePoint -Item $brainRootInfo)) {
        $reparseSkipped++
    }
}

$cacheFileCount = 0
if (Test-Path -LiteralPath $cacheRoot -PathType Container) {
    $cacheRootInfo = Get-Item -LiteralPath $cacheRoot -Force -ErrorAction SilentlyContinue
    if ($cacheRootInfo -and -not (Test-IsReparsePoint -Item $cacheRootInfo)) {
        $oldCacheFiles = @(Get-ChildItem -LiteralPath $cacheRootInfo.FullName -File -Force -ErrorAction SilentlyContinue |
            Where-Object { $_.LastWriteTime -lt $cutoff })
        foreach ($cf in $oldCacheFiles) {
            if ((Test-IsReparsePoint -Item $cf) -or (-not (Test-IsSubPath -CandidatePath $cf.FullName -AllowedRoot $cacheRootInfo.FullName))) {
                $reparseSkipped++
                continue
            }
            $fileLen = [int64]$cf.Length
            if ($DryRun.IsPresent) {
                $cacheFileCount++
                $cleanedFileCount++
                $cleanedBytes += $fileLen
            } else {
                try {
                    Remove-Item -LiteralPath $cf.FullName -Force -ErrorAction Stop
                    $cacheFileCount++
                    $cleanedFileCount++
                    $cleanedBytes += $fileLen
                } catch {
                    $skippedCount++
                }
            }
        }
    } elseif ($cacheRootInfo -and (Test-IsReparsePoint -Item $cacheRootInfo)) {
        $reparseSkipped++
    }
}

$brainTotalMB = [math]::Round(((Get-SafeDirectoryBytes -RootPath $brainRoot -Recursive) / 1MB), 2)
$cacheTotalMB = [math]::Round(((Get-SafeDirectoryBytes -RootPath $cacheRoot) / 1MB), 2)

$cleanedMB = [math]::Round(($cleanedBytes / 1MB), 2)
$modeTag = if ($DryRun.IsPresent) { 'DRYRUN' } else { 'CLEAN' }
$logMsg = "[DiskClean] $modeTag RetentionDays=$RetentionDays EligibleConv=$eligibleConvCount Files=$cleanedFileCount CacheFiles=$cacheFileCount FreedMB=$cleanedMB Skipped=$skippedCount ReparseSkipped=$reparseSkipped BrainTotalMB=$brainTotalMB CacheTotalMB=$cacheTotalMB"
Write-HousekeeperLog -Path $LogPath -Message $logMsg

$textMsg = if ($DryRun.IsPresent) {
    ("[演练模式] 保留期={0}天，命中过期会话目录={1}个，预计可清理文件={2}个（其中缓存文件={3}个），预计释放={4:N2} MB，跳过重解析点={5}个。" -f $RetentionDays, $eligibleConvCount, $cleanedFileCount, $cacheFileCount, $cleanedMB, $reparseSkipped)
} else {
    ("磁盘清理完成：保留期={0}天，命中过期会话目录={1}个，已清理文件={2}个（其中缓存文件={3}个），释放={4:N2} MB，跳过占用={5}个，跳过重解析点={6}个。" -f $RetentionDays, $eligibleConvCount, $cleanedFileCount, $cacheFileCount, $cleanedMB, $skippedCount, $reparseSkipped)
}

Write-DiskOutput -Action $modeTag -Retention $RetentionDays -EligibleConv $eligibleConvCount -Files $cleanedFileCount -CacheFiles $cacheFileCount -FreedMB $cleanedMB -Skipped $skippedCount -ReparseSkipped $reparseSkipped -BrainTotalMB $brainTotalMB -CacheTotalMB $cacheTotalMB -TextMessage $textMsg
exit 0
