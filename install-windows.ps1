[CmdletBinding()]
param(
    [string]$TargetHome = $env:USERPROFILE,
    [switch]$SkipRouter,
    [switch]$SkipWallpaper,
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

        if (Test-Path -LiteralPath $destDir) {
            $destItem = Get-Item -LiteralPath $destDir -Force
            if ($destItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
                throw "目标插件路径为符号链接/重解析点，出于安全策略拒绝覆盖：$destDir"
            }
            Move-Item -LiteralPath $destDir -Destination $backupDir -Force
        }

        try {
            Move-Item -LiteralPath $stageDir -Destination $destDir -Force
        } catch {
            if ((Test-Path -LiteralPath $backupDir) -and -not (Test-Path -LiteralPath $destDir)) {
                Move-Item -LiteralPath $backupDir -Destination $destDir -Force
            }
            throw
        }

        if (Test-Path -LiteralPath $backupDir) {
            try {
                $backupItem = Get-Item -LiteralPath $backupDir -Force
                if ($backupItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
                    $backupItem.Delete()
                } else {
                    Remove-Item -LiteralPath $backupDir -Recurse -Force
                }
            } catch {
                Write-Warning "未能清理旧备份目录 $backupDir：$($_.Exception.Message)"
            }
        }
    } finally {
        if (Test-Path -LiteralPath $stageDir) {
            Remove-Item -LiteralPath $stageDir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }

    return $destDir
}

Write-Host ""
Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "  Antigravity 插件安装器 (Windows)" -ForegroundColor Cyan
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

if (-not $SkipRouter -and -not $SkipConfigTemplate) {
    $templatePath = Join-Path $bundleRoot "templates\orzic-router-config.example.json"
    $dataDir = Join-Path $resolvedHome ".gemini\antigravity\plugin_data\orzic-router"
    $configPath = Join-Path $dataDir "config.json"

    if (Test-Path -LiteralPath $configPath) {
        Write-Host "[保留] 检测到已有配置文件，已完整保留未覆盖：$configPath" -ForegroundColor Yellow
    } else {
        if (-not (Test-Path -LiteralPath $templatePath -PathType Leaf)) {
            throw "安装包缺少配置模板：$templatePath"
        }
        if (-not (Test-Path -LiteralPath $dataDir -PathType Container)) {
            New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
        }
        [System.IO.File]::Copy($templatePath, $configPath, $false)
        Write-Host "[成功] 已写入脱敏初始配置模板（API Key 为空）-> $configPath" -ForegroundColor Green
    }
} elseif (-not $SkipRouter -and $SkipConfigTemplate) {
    Write-Host "[跳过] 已跳过配置模板复制 (-SkipConfigTemplate)" -ForegroundColor Yellow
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
Write-Host "     orzic-router 与 agy-iqpi-wallpaper 处于已启用状态。"
Write-Host "  2. 打开右侧 Orzic Router -> 外部服务商，填写你自己的"
Write-Host "     API Key 并点击保存；"
Write-Host "     打开右侧「壁纸」面板选择或上传本机壁纸即可使用。"
Write-Host ""
