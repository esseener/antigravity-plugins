@echo off
chcp 65001 >nul
setlocal

where git >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 git 命令，请先安装 Git for Windows 后重试。
  pause
  exit /b 1
)

echo [更新] 正在从远程仓库拉取最新代码 (git pull --ff-only)...
git -C "%~dp0." pull --ff-only
if errorlevel 1 (
  echo.
  echo [错误] 拉取更新失败：请检查网络连接，或确认本地没有未提交的修改冲突。
  echo        如仅需重新安装当前本地插件文件，请改用「Windows-双击一键安装.bat」。
  pause
  exit /b 1
)

echo.
echo [安装] 正在同步最新三件套插件到本机（已有 config.json / wallpaper.json 与 API Key 会自动保留）...
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-windows.ps1" %*
set "EXIT_CODE=%ERRORLEVEL%"
if not "%EXIT_CODE%"=="0" (
  echo.
  echo [错误] 更新安装失败，退出码：%EXIT_CODE%
)
echo.
pause
exit /b %EXIT_CODE%
