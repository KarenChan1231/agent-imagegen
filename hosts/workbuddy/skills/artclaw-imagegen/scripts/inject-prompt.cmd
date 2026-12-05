@echo off
rem Compatibility shim: a 0.1.x install pinned the UserPromptSubmit hook to
rem skills\artclaw-imagegen\scripts\inject-prompt.cmd. After the rename to
rem agent-imagegen the real launcher lives one directory over; forward to it
rem so an in-place update never silently stops prompt injection.
rem The real launcher resolves the host's current node.exe at run time.
setlocal
set "REAL=%~dp0..\..\agent-imagegen\scripts\inject-prompt.cmd"
if exist "%REAL%" (
  call "%REAL%" %*
) else (
  rem New skill not installed yet: try running the mjs beside us via current node.
  node "%~dp0inject-prompt.mjs" 2>nul
)
endlocal
exit /b 0
