@echo off
rem WorkBuddy PostToolUse hook launcher for agent-imagegen.
rem Resolve the host's CURRENT bundled node.exe at run time; never write to
rem stderr and never return non-zero, so observation cannot break any tool.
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
  "!NODE_EXE!" "%~dp0observe-tool.mjs" 2>nul
) else (
  node "%~dp0observe-tool.mjs" 2>nul
)
endlocal
exit /b 0
