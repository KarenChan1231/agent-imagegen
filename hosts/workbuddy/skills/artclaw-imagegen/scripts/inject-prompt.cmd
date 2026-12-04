@echo off
rem WorkBuddy UserPromptSubmit hook launcher.
rem Resolve the host's CURRENT bundled node.exe at run time. WorkBuddy upgrades
rem its bundled node (22.22.2-6 -> 22.23.4-6 -> ...) on restart; a hook command
rem pinned to one version silently stops injecting with no error at all.
rem Never write to stderr and never return non-zero: a hook must not block the
rem user's message.
setlocal EnableDelayedExpansion
set "VROOT=%USERPROFILE%\.workbuddy\binaries\node\versions"
set "NODE_EXE="
if exist "%VROOT%\current" (
  for /f "usebackq tokens=1" %%V in ("%VROOT%\current") do set "CUR=%%V"
  if defined CUR if exist "%VROOT%\!CUR!\node.exe" set "NODE_EXE=%VROOT%\!CUR!\node.exe"
)
if not defined NODE_EXE (
  for /f "delims=" %%N in ('where node 2^>nul') do if not defined NODE_EXE set "NODE_EXE=%%N"
)
if defined NODE_EXE (
  "!NODE_EXE!" "%~dp0inject-prompt.mjs" 2>nul
) else (
  node "%~dp0inject-prompt.mjs" 2>nul
)
endlocal
exit /b 0
