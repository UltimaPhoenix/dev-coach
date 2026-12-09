@ECHO OFF
REM devcoach-cli for an agent whose shell is cmd or PowerShell: the twin of bin/devcoach-cli.
SETLOCAL
SET "DEVCOACH_COMMAND=devcoach-cli"
node "%~dp0..\dist\bin.js" %*
EXIT /B %ERRORLEVEL%
