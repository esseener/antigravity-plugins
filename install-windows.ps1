[CmdletBinding()]
param(
    [string]$TargetHome = $env:USERPROFILE,
    [switch]$SkipRouter,
    [switch]$SkipWallpaper,
    [switch]$SkipHousekeeper,
    [switch]$SkipConfigTemplate
)

$ErrorActionPreference = 'Stop'
try {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
} catch {}

if ([string]::IsNullOrWhiteSpace($TargetHome)) {
    Write-Error "参数 -TargetHome 不能为空。"
    exit 1
}

$resolvedHome = [System.IO.Path]::GetFullPath($TargetHome.Trim())
$bundleRoot = $PSScriptRoot
$pluginsRoot = Join-Path $resolvedHome ".gemini\config\plugins"

function Test-IsSubPath {
    param(
        [Parameter(Mandatory = $true)][string]$ChildPath,
        [Parameter(Mandatory = $true)][string]$RootPath
    )

    $normRoot = [System.IO.Path]::GetFullPath($RootPath).TrimEnd('\') + '\'
    $normChild = [System.IO.Path]::GetFullPath($ChildPath)
    return $normChild.StartsWith($normRoot, [System.StringComparison]::OrdinalIgnoreCase)
}

function Assert-SafeTargetUnderRoot {
    param(
        [Parameter(Mandatory = $true)][string]$TargetPath,
        [Parameter(Mandatory = $true)][string]$RootPath
    )

    $normRoot = [System.IO.Path]::GetFullPath($RootPath).TrimEnd('\')
    $normTarget = [System.IO.Path]::GetFullPath($TargetPath).TrimEnd('\')
    if (-not ($normTarget.Equals($normRoot, [System.StringComparison]::OrdinalIgnoreCase) -or (Test-IsSubPath -ChildPath $TargetPath -RootPath $RootPath))) {
        throw "目标路径超出允许根目录范围，拒绝写入：$TargetPath"
    }

    $rel = if ($normTarget.Length -gt $normRoot.Length) {
        $normTarget.Substring($normRoot.Length).TrimStart('\')
    } else {
        ''
    }
    $curr = $normRoot

    foreach ($seg in ($rel -split '\\')) {
        if ([string]::IsNullOrEmpty($seg)) { continue }
        $curr = Join-Path $curr $seg
        $existing = Get-Item -LiteralPath $curr -Force -ErrorAction SilentlyContinue
        if ($null -ne $existing) {
            if ($existing.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
                throw "目标路径包含符号链接/重解析点，出于安全策略拒绝覆盖：$curr"
            }
        }
    }
}

function Remove-PathSafely {
    param([Parameter(Mandatory = $true)][string]$PathToRemove)

    $rootItem = Get-Item -LiteralPath $PathToRemove -Force -ErrorAction SilentlyContinue
    if ($null -eq $rootItem) {
        return
    }

    if ($rootItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
        if ($rootItem.Attributes -band [System.IO.FileAttributes]::Directory) {
            [System.IO.Directory]::Delete($rootItem.FullName, $false)
        } else {
            [System.IO.File]::Delete($rootItem.FullName)
        }
        return
    }

    if (-not ($rootItem.Attributes -band [System.IO.FileAttributes]::Directory)) {
        [System.IO.File]::Delete($rootItem.FullName)
        return
    }

    $rootFull = [System.IO.Path]::GetFullPath($rootItem.FullName)
    $dirStack = New-Object 'System.Collections.Generic.Stack[System.IO.DirectoryInfo]'
    $dirsPostOrder = New-Object 'System.Collections.Generic.List[string]'
    $dirStack.Push($rootItem)

    while ($dirStack.Count -gt 0) {
        $currDir = $dirStack.Pop()
        $currFull = [System.IO.Path]::GetFullPath($currDir.FullName)
        if ($currFull -ne $rootFull -and -not (Test-IsSubPath -ChildPath $currFull -RootPath $rootFull)) {
            continue
        }
        if ($currDir.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
            [System.IO.Directory]::Delete($currFull, $false)
            continue
        }

        [void]$dirsPostOrder.Add($currFull)

        $entries = @()
        try {
            $entries = $currDir.GetFileSystemInfos()
        } catch {
            continue
        }

        foreach ($entry in $entries) {
            $entryFull = [System.IO.Path]::GetFullPath($entry.FullName)
            if (-not (Test-IsSubPath -ChildPath $entryFull -RootPath $rootFull)) {
                continue
            }
            if ($entry.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
                if ($entry.Attributes -band [System.IO.FileAttributes]::Directory) {
                    [System.IO.Directory]::Delete($entryFull, $false)
                } else {
                    [System.IO.File]::Delete($entryFull)
                }
            } elseif ($entry -is [System.IO.DirectoryInfo]) {
                $dirStack.Push($entry)
            } else {
                [System.IO.File]::Delete($entryFull)
            }
        }
    }

    for ($i = $dirsPostOrder.Count - 1; $i -ge 0; $i--) {
        $d = $dirsPostOrder[$i]
        if ([System.IO.Directory]::Exists($d)) {
            [System.IO.Directory]::Delete($d, $false)
        }
    }
}

function Install-PluginSafely {
    param(
        [Parameter(Mandatory = $true)][string]$PluginName,
        [Parameter(Mandatory = $true)][string]$SourceDir,
        [Parameter(Mandatory = $true)][string]$DestRoot
    )

    if (-not (Test-Path -LiteralPath $SourceDir -PathType Container)) {
        throw "安装包缺少插件目录：$SourceDir"
    }

    if (-not (Test-Path -LiteralPath $DestRoot -PathType Container)) {
        New-Item -ItemType Directory -Path $DestRoot -Force | Out-Null
    }

    $destDir = Join-Path $DestRoot $PluginName
    $suffix = [guid]::NewGuid().ToString("N").Substring(0, 8)
    $stageDir = Join-Path $DestRoot ".tmp-$PluginName-$suffix"
    $backupDir = Join-Path $DestRoot ".bak-$PluginName-$suffix"

    try {
        Copy-Item -LiteralPath $SourceDir -Destination $stageDir -Recurse -Force

        $movedToBackup = $false
        $destExisting = Get-Item -LiteralPath $destDir -Force -ErrorAction SilentlyContinue
        if ($null -ne $destExisting) {
            if ($destExisting.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
                throw "目标插件路径为符号链接/重解析点，出于安全策略拒绝覆盖：$destDir"
            }
            try {
                Move-Item -LiteralPath $destDir -Destination $backupDir -Force -ErrorAction Stop
                $movedToBackup = $true
            } catch [System.IO.IOException] {
                # Active MCP/sidecar process may hold CWD on $destDir while Antigravity is running; fall back to verified in-place sync
                $movedToBackup = $false
            }
        }

        if ($movedToBackup -or -not (Test-Path -LiteralPath $destDir)) {
            try {
                Move-Item -LiteralPath $stageDir -Destination $destDir -Force
            } catch {
                if ((Test-Path -LiteralPath $backupDir) -and -not (Test-Path -LiteralPath $destDir)) {
                    Move-Item -LiteralPath $backupDir -Destination $destDir -Force
                }
                throw
            }
        } else {
            # In-place verified sync when directory handle is held by a running IDE session
            $stageFull = ([System.IO.Path]::GetFullPath($stageDir)).TrimEnd('\') + '\'
            $stageRelSet = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)

            Get-ChildItem -LiteralPath $stageDir -Recurse -Force | ForEach-Object {
                $rel = $_.FullName.Substring($stageFull.Length)
                [void]$stageRelSet.Add($rel)
                $targetPath = Join-Path $destDir $rel
                Assert-SafeTargetUnderRoot -TargetPath $targetPath -RootPath $destDir

                if ($_.PSIsContainer) {
                    if (-not (Test-Path -LiteralPath $targetPath)) {
                        New-Item -ItemType Directory -Path $targetPath -Force | Out-Null
                    }
                } else {
                    $parentDir = Split-Path -Path $targetPath -Parent
                    Assert-SafeTargetUnderRoot -TargetPath $parentDir -RootPath $destDir
                    if (-not (Test-Path -LiteralPath $parentDir)) {
                        New-Item -ItemType Directory -Path $parentDir -Force | Out-Null
                    }
                    Copy-Item -LiteralPath $_.FullName -Destination $targetPath -Force
                }
            }

            # Safe non-traversing scan of $destDir to prune obsolete entries without following ReparsePoints
            $destRootItem = Get-Item -LiteralPath $destDir -Force
            if ($destRootItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
                throw "目标插件路径为符号链接/重解析点，拒绝清理：$destDir"
            }
            $destFull = ([System.IO.Path]::GetFullPath($destDir)).TrimEnd('\') + '\'
            $scanStack = New-Object 'System.Collections.Generic.Stack[System.IO.DirectoryInfo]'
            $obsoleteFiles = New-Object 'System.Collections.Generic.List[string]'
            $obsoleteDirs = New-Object 'System.Collections.Generic.List[string]'
            $scanStack.Push($destRootItem)

            while ($scanStack.Count -gt 0) {
                $curr = $scanStack.Pop()
                foreach ($entry in $curr.GetFileSystemInfos()) {
                    $entryFull = [System.IO.Path]::GetFullPath($entry.FullName)
                    if (-not (Test-IsSubPath -ChildPath $entryFull -RootPath $destDir)) {
                        continue
                    }
                    $rel = $entryFull.Substring($destFull.Length)
                    if ($entry.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
                        [void]$obsoleteFiles.Add($entryFull)
                        continue
                    }
                    if ($entry -is [System.IO.DirectoryInfo]) {
                        if (-not $stageRelSet.Contains($rel)) {
                            [void]$obsoleteDirs.Add($entryFull)
                        } else {
                            $scanStack.Push($entry)
                        }
                    } else {
                        if (-not $stageRelSet.Contains($rel)) {
                            [void]$obsoleteFiles.Add($entryFull)
                        }
                    }
                }
            }

            foreach ($f in $obsoleteFiles) {
                try {
                    Remove-PathSafely -PathToRemove $f
                } catch {
                    Write-Warning "未能清理旧文件 ${f}：$($_.Exception.Message)"
                }
            }
            foreach ($d in ($obsoleteDirs | Sort-Object { $_.Length } -Descending)) {
                try {
                    Remove-PathSafely -PathToRemove $d
                } catch {
                    Write-Warning "未能清理旧目录 ${d}：$($_.Exception.Message)"
                }
            }
            Write-Host "[提示] 目标目录正被运行中的进程占用，已安全热更新文件：$destDir" -ForegroundColor Yellow
        }

        if (Get-Item -LiteralPath $backupDir -Force -ErrorAction SilentlyContinue) {
            try {
                Remove-PathSafely -PathToRemove $backupDir
            } catch {
                Write-Warning "未能清理旧备份目录 $backupDir：$($_.Exception.Message)"
            }
        }
    } finally {
        if (Get-Item -LiteralPath $stageDir -Force -ErrorAction SilentlyContinue) {
            try {
                Remove-PathSafely -PathToRemove $stageDir
            } catch {
                # Ignore stage cleanup failure
            }
        }
    }

    return $destDir
}

Write-Host ""
Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "  Antigravity 三件套插件安装器 (Windows)" -ForegroundColor Cyan
Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "目标用户目录: $resolvedHome"
Write-Host "插件安装目录: $pluginsRoot"
Write-Host ""

$installedPlugins = @()

if (-not $SkipRouter) {
    $routerSrc = Join-Path $bundleRoot "plugins\orzic-router"
    $routerDest = Install-PluginSafely -PluginName "orzic-router" -SourceDir $routerSrc -DestRoot $pluginsRoot
    Write-Host "[成功] 已安装插件 orzic-router -> $routerDest" -ForegroundColor Green
    $installedPlugins += @{ Name = "orzic-router"; Path = $routerDest }
} else {
    Write-Host "[跳过] 已跳过 orzic-router 安装 (-SkipRouter)" -ForegroundColor Yellow
}

if (-not $SkipWallpaper) {
    $wallpaperSrc = Join-Path $bundleRoot "plugins\agy-iqpi-wallpaper"
    $wallpaperDest = Install-PluginSafely -PluginName "agy-iqpi-wallpaper" -SourceDir $wallpaperSrc -DestRoot $pluginsRoot
    Write-Host "[成功] 已安装插件 agy-iqpi-wallpaper -> $wallpaperDest" -ForegroundColor Green
    $installedPlugins += @{ Name = "agy-iqpi-wallpaper"; Path = $wallpaperDest }
} else {
    Write-Host "[跳过] 已跳过 agy-iqpi-wallpaper 安装 (-SkipWallpaper)" -ForegroundColor Yellow
}

if (-not $SkipHousekeeper) {
    $hkSrc = Join-Path $bundleRoot "plugins\antigravity-housekeeper"
    $hkDest = Install-PluginSafely -PluginName "antigravity-housekeeper" -SourceDir $hkSrc -DestRoot $pluginsRoot
    Write-Host "[成功] 已安装插件 antigravity-housekeeper -> $hkDest" -ForegroundColor Green
    $installedPlugins += @{ Name = "antigravity-housekeeper"; Path = $hkDest }
} else {
    Write-Host "[跳过] 已跳过 antigravity-housekeeper 安装 (-SkipHousekeeper)" -ForegroundColor Yellow
}

if (-not $SkipRouter -and -not $SkipConfigTemplate) {
    $templatePath = Join-Path $bundleRoot "templates\orzic-router-config.example.json"
    $dataDir = Join-Path $resolvedHome ".gemini\antigravity\plugin_data\orzic-router"
    $configPath = Join-Path $dataDir "config.json"

    $existingRouterCfg = Get-Item -LiteralPath $configPath -Force -ErrorAction SilentlyContinue
    if ($null -ne $existingRouterCfg) {
        if ($existingRouterCfg.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
            throw "目标配置路径为符号链接/重解析点，出于安全策略拒绝覆盖：$configPath"
        }
        Write-Host "[保留] 检测到已有配置文件，已完整保留未覆盖：$configPath" -ForegroundColor Yellow
    } else {
        if (-not (Test-Path -LiteralPath $templatePath -PathType Leaf)) {
            throw "安装包缺少配置模板：$templatePath"
        }
        Assert-SafeTargetUnderRoot -TargetPath $dataDir -RootPath $resolvedHome
        if (-not (Test-Path -LiteralPath $dataDir -PathType Container)) {
            New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
        }
        [System.IO.File]::Copy($templatePath, $configPath, $false)
        Write-Host "[成功] 已写入脱敏初始配置模板（API Key 为空）-> $configPath" -ForegroundColor Green
    }
} elseif (-not $SkipRouter -and $SkipConfigTemplate) {
    Write-Host "[跳过] 已跳过 orzic-router 配置模板复制 (-SkipConfigTemplate)" -ForegroundColor Yellow
}

if (-not $SkipHousekeeper -and -not $SkipConfigTemplate) {
    $hkTemplatePath = Join-Path $bundleRoot "templates\antigravity-housekeeper-config.example.json"
    $hkDataDir = Join-Path $resolvedHome ".gemini\antigravity\plugin_data\antigravity-housekeeper"
    $hkConfigPath = Join-Path $hkDataDir "config.json"

    $existingHkCfg = Get-Item -LiteralPath $hkConfigPath -Force -ErrorAction SilentlyContinue
    if ($null -ne $existingHkCfg) {
        if ($existingHkCfg.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
            throw "目标配置路径为符号链接/重解析点，出于安全策略拒绝覆盖：$hkConfigPath"
        }
        Write-Host "[保留] 检测到已有自动保洁配置，已完整保留未覆盖：$hkConfigPath" -ForegroundColor Yellow
    } else {
        if (-not (Test-Path -LiteralPath $hkTemplatePath -PathType Leaf)) {
            throw "安装包缺少自动保洁配置模板：$hkTemplatePath"
        }
        Assert-SafeTargetUnderRoot -TargetPath $hkDataDir -RootPath $resolvedHome
        if (-not (Test-Path -LiteralPath $hkDataDir -PathType Container)) {
            New-Item -ItemType Directory -Path $hkDataDir -Force | Out-Null
        }
        [System.IO.File]::Copy($hkTemplatePath, $hkConfigPath, $false)
        Write-Host "[成功] 已写入自动保洁脱敏初始配置模板 -> $hkConfigPath" -ForegroundColor Green
    }
} elseif (-not $SkipHousekeeper -and $SkipConfigTemplate) {
    Write-Host "[跳过] 已跳过 antigravity-housekeeper 配置模板复制 (-SkipConfigTemplate)" -ForegroundColor Yellow
}

Write-Host ""
Write-Host "--- 运行环境检查 ---" -ForegroundColor Cyan

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if ($nodeCmd) {
    $nodeVersion = (& $nodeCmd.Source -v 2>&1) -join ""
    Write-Host "[环境] Node.js 已就绪：$nodeVersion" -ForegroundColor Green
} else {
    Write-Host "[警告] 未检测到 Node.js（node 命令不在 PATH 中）。" -ForegroundColor Yellow
    Write-Host "       请先安装 Node.js（建议 v20+），否则插件后台服务与脚本将无法启动。" -ForegroundColor Yellow
}

$agyCmd = Get-Command agy -ErrorAction SilentlyContinue
if ($agyCmd) {
    if ($installedPlugins.Count -gt 0) {
        Write-Host ""
        Write-Host "--- 插件严格校验 (agy plugin validate --strict) ---" -ForegroundColor Cyan
        foreach ($plugin in $installedPlugins) {
            & $agyCmd.Source plugin validate --strict $plugin.Path
            if ($LASTEXITCODE -ne 0) {
                throw "插件严格校验失败：$($plugin.Name) (退出码: $LASTEXITCODE)"
            }
            Write-Host "[校验通过] $($plugin.Name) 符合 Antigravity 插件规范。" -ForegroundColor Green
        }
    }
} else {
    Write-Host "[提示] 未在 PATH 中检测到 agy 命令，已跳过自动校验；打开 Antigravity 后将自动识别插件。" -ForegroundColor Yellow
}

Write-Host ""
Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "  安装完成！接下来请完成以下 2 步收尾：" -ForegroundColor Cyan
Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "  1. 打开或重启 Antigravity，进入「插件 (Plugins)」确认"
Write-Host "     orzic-router、agy-iqpi-wallpaper 与 antigravity-housekeeper 均已启用。"
Write-Host "  2. 打开右侧 Orzic Router -> 外部服务商，填写你自己的"
Write-Host "     API Key 并点击保存；"
Write-Host "     打开右侧「壁纸」面板选择或上传本机壁纸；"
Write-Host "     打开右侧「自动保洁」面板确认受保护业务进程与内存阈值。"
Write-Host ""
