@echo off
rem Starts the backend like "Start Quiz Assistant.bat", but also lets other
rem computers on this network use it, each with the extension installed.
rem Sharing lasts until this window is closed; the next ordinary start is
rem back to this computer only.
call "%~dp0Start Quiz Assistant.bat" share %*
