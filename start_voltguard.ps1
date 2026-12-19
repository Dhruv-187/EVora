$Root = "D:\Internship\VoltRoute"

Start-Process -FilePath "C:\Users\aman1\AppData\Local\Programs\Python\Python311\python.exe" `
  -ArgumentList "-m uvicorn api.main:app --host 127.0.0.1 --port 8003" `
  -WorkingDirectory "$Root\team-worktrees\battery\battery-intelligence"

Start-Process -FilePath "node" `
  -ArgumentList "src/server.js" `
  -WorkingDirectory "$Root\team-worktrees\backend"

Start-Process -FilePath "npm.cmd" `
  -ArgumentList "run dev -- --host 127.0.0.1 --port 5173" `
  -WorkingDirectory "$Root\frontend"

Write-Host "Started VoltGuard services:"
Write-Host "  Frontend: http://localhost:5173"
Write-Host "  Express Ops: http://127.0.0.1:8002"
Write-Host "  FastAPI ML: http://127.0.0.1:8003"
