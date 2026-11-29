# Starts the backend and the frontend, each in its own window. Run from anywhere:
#   powershell -ExecutionPolicy Bypass -File start.ps1
$root = $PSScriptRoot
Start-Process powershell -WorkingDirectory $root -ArgumentList '-NoExit', '-Command', '.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --app-dir backend'
Start-Process powershell -WorkingDirectory $root -ArgumentList '-NoExit', '-Command', 'npm.cmd --prefix frontend run dev'
Write-Output 'Starting. Open http://localhost:5173'
