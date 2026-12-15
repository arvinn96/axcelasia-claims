' Starts Axcelasia Claims in the background (no window). Used by auto-start at Windows sign-in.
' Messages go to data\logs\server.log.
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
If Not fso.FolderExists(dir & "\data") Then fso.CreateFolder(dir & "\data")
If Not fso.FolderExists(dir & "\data\logs") Then fso.CreateFolder(dir & "\data\logs")
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = dir
sh.Environment("Process")("CLAIMS_NO_BROWSER") = "1"
sh.Run "cmd /c start.bat < nul > ""data\logs\server.log"" 2>&1", 0, False
