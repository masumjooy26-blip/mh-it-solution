// ELIS Personal AI Desktop Assistant - Native Windows System Tray & App Launcher
// Compatible with built-in Windows .NET Framework 4.x C# 5 compiler (csc.exe)
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Net.Sockets;
using System.Threading;
using System.Windows.Forms;

namespace ElisDesktopBot
{
    internal static class Program
    {
        private static Mutex _singleInstanceMutex;

        [STAThread]
        private static void Main()
        {
            bool createdNew;
            _singleInstanceMutex = new Mutex(true, "ELIS_Personal_AI_Desktop_Assistant_SingleInstance", out createdNew);
            if (!createdNew)
            {
                LauncherContext.OpenAppWindowOnly();
                return;
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new LauncherContext());
        }
    }

    internal sealed class LauncherContext : ApplicationContext
    {
        private readonly string _baseDir;
        private readonly NotifyIcon _trayIcon;
        private Process _nodeProcess;
        private Process _bridgeProcess;
        private bool _exiting;

        public LauncherContext()
        {
            _baseDir = AppDomain.CurrentDomain.BaseDirectory;

            ContextMenuStrip menu = new ContextMenuStrip();
            menu.Items.Add("Open ELIS Desktop Window", null, delegate { OpenAppWindowOnly(); });
            menu.Items.Add("Edit .env (Set Gemini API Key)", null, delegate { OpenEnvFile(); });
            menu.Items.Add("Open Project Folder", null, delegate { OpenProjectFolder(); });
            menu.Items.Add("Restart ELIS Core & Bridge", null, delegate { RestartServices(); });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Exit ELIS", null, delegate { ShutdownAndExit(); });

            _trayIcon = new NotifyIcon();
            _trayIcon.Icon = CreateElisTrayIcon();
            _trayIcon.Text = "ELIS — Personal AI Desktop Assistant";
            _trayIcon.ContextMenuStrip = menu;
            _trayIcon.Visible = true;
            _trayIcon.DoubleClick += delegate { OpenAppWindowOnly(); };

            Thread bootThread = new Thread(BootstrapAndLaunch);
            bootThread.IsBackground = true;
            bootThread.Start();
        }

        private void BootstrapAndLaunch()
        {
            try
            {
                if (!CommandExists("node"))
                {
                    MessageBox.Show(
                        "Node.js (v20+) is required to run ELIS.\nPlease install Node.js from https://nodejs.org/ and launch ELIS_Assistant.exe again.",
                        "ELIS Desktop Assistant",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Warning
                    );
                    ShutdownAndExit();
                    return;
                }

                string envPath = Path.Combine(_baseDir, ".env");
                string envExamplePath = Path.Combine(_baseDir, ".env.example");
                if (!File.Exists(envPath) && File.Exists(envExamplePath))
                {
                    File.Copy(envExamplePath, envPath, false);
                }

                string nodeModulesPath = Path.Combine(_baseDir, "node_modules");
                string tsxCmdPath = Path.Combine(nodeModulesPath, ".bin", "tsx.cmd");
                if (!Directory.Exists(nodeModulesPath) || !File.Exists(tsxCmdPath))
                {
                    _trayIcon.ShowBalloonTip(4000, "ELIS Setup", "Installing dependencies for first run...", ToolTipIcon.Info);
                    ProcessStartInfo installPsi = new ProcessStartInfo();
                    installPsi.FileName = "cmd.exe";
                    installPsi.Arguments = "/c npm install || npm install --legacy-peer-deps";
                    installPsi.WorkingDirectory = _baseDir;
                    installPsi.UseShellExecute = true;
                    Process installProc = Process.Start(installPsi);
                    if (installProc != null) installProc.WaitForExit();
                }

                StartBackendProcesses();

                if (WaitForPort(3000, 35000))
                {
                    bool needsApiKey = false;
                    try
                    {
                        if (File.Exists(envPath))
                        {
                            string envText = File.ReadAllText(envPath);
                            if (envText.Contains("MY_GEMINI_API_KEY"))
                            {
                                needsApiKey = true;
                            }
                        }
                    }
                    catch { }

                    if (needsApiKey)
                    {
                        _trayIcon.ShowBalloonTip(4500, "ELIS Online (Set API Key for AI)", "ELIS Desktop is open. Right-click the tray icon -> Edit .env to paste your Gemini API Key anytime.", ToolTipIcon.Info);
                    }
                    else
                    {
                        _trayIcon.ShowBalloonTip(3000, "ELIS Online", "ELIS Control Center is running.", ToolTipIcon.Info);
                    }
                    OpenAppWindowOnly();
                }
                else
                {
                    MessageBox.Show(
                        "ELIS server took too long to start on port 3000.\nRun START_ELIS.bat to inspect console output.",
                        "ELIS Startup Timeout",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error
                    );
                }
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "ELIS launcher error: " + ex.Message,
                    "ELIS Error",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
            }
        }

        private void StartBackendProcesses()
        {
            if (!IsPortOpen(3000))
            {
                ProcessStartInfo nodePsi = new ProcessStartInfo();
                nodePsi.FileName = "cmd.exe";
                nodePsi.Arguments = "/c npm run dev";
                nodePsi.WorkingDirectory = _baseDir;
                nodePsi.CreateNoWindow = true;
                nodePsi.UseShellExecute = false;
                nodePsi.WindowStyle = ProcessWindowStyle.Hidden;
                _nodeProcess = Process.Start(nodePsi);
            }

            string bridgeScript = Path.Combine(_baseDir, "elis_windows_bridge.py");
            if (File.Exists(bridgeScript) && CommandExists("python") && !IsPortOpen(8765))
            {
                ProcessStartInfo pyPsi = new ProcessStartInfo();
                pyPsi.FileName = "python";
                pyPsi.Arguments = "\"" + bridgeScript + "\"";
                pyPsi.WorkingDirectory = _baseDir;
                pyPsi.CreateNoWindow = true;
                pyPsi.UseShellExecute = false;
                pyPsi.WindowStyle = ProcessWindowStyle.Hidden;
                _bridgeProcess = Process.Start(pyPsi);
            }
        }

        private void RestartServices()
        {
            KillProcessTree(_nodeProcess);
            KillProcessTree(_bridgeProcess);
            _nodeProcess = null;
            _bridgeProcess = null;
            Thread.Sleep(500);
            StartBackendProcesses();
            if (WaitForPort(3000, 25000))
            {
                _trayIcon.ShowBalloonTip(2500, "ELIS Restarted", "Core and Windows Bridge are online.", ToolTipIcon.Info);
                OpenAppWindowOnly();
            }
        }

        private void OpenEnvFile()
        {
            try
            {
                string envPath = Path.Combine(_baseDir, ".env");
                string envExamplePath = Path.Combine(_baseDir, ".env.example");
                if (!File.Exists(envPath) && File.Exists(envExamplePath))
                {
                    File.Copy(envExamplePath, envPath, false);
                }
                Process.Start("notepad.exe", "\"" + envPath + "\"");
            }
            catch { }
        }

        private void OpenProjectFolder()
        {
            try
            {
                Process.Start("explorer.exe", "\"" + _baseDir + "\"");
            }
            catch { }
        }

        private void ShutdownAndExit()
        {
            if (_exiting) return;
            _exiting = true;
            KillProcessTree(_nodeProcess);
            KillProcessTree(_bridgeProcess);
            if (_trayIcon != null)
            {
                _trayIcon.Visible = false;
                _trayIcon.Dispose();
            }
            Application.Exit();
        }

        public static void OpenAppWindowOnly()
        {
            string url = "http://localhost:3000";
            string profileDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "ELIS_Desktop_App_Profile"
            );

            string[] edgeCandidates = new string[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Microsoft", "Edge", "Application", "msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Microsoft", "Edge", "Application", "msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Microsoft", "Edge", "Application", "msedge.exe")
            };

            foreach (string edgePath in edgeCandidates)
            {
                if (File.Exists(edgePath))
                {
                    Process.Start(edgePath, string.Format("--app={0} --user-data-dir=\"{1}\" --window-size=1380,880", url, profileDir));
                    return;
                }
            }

            string[] chromeCandidates = new string[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Google", "Chrome", "Application", "chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Google", "Chrome", "Application", "chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Google", "Chrome", "Application", "chrome.exe")
            };

            foreach (string chromePath in chromeCandidates)
            {
                if (File.Exists(chromePath))
                {
                    Process.Start(chromePath, string.Format("--app={0} --user-data-dir=\"{1}\" --window-size=1380,880", url, profileDir));
                    return;
                }
            }

            Process.Start(url);
        }

        private static bool CommandExists(string command)
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = "where";
                psi.Arguments = command;
                psi.CreateNoWindow = true;
                psi.UseShellExecute = false;
                Process p = Process.Start(psi);
                if (p == null) return false;
                p.WaitForExit(3000);
                return p.ExitCode == 0;
            }
            catch
            {
                return false;
            }
        }

        private static bool IsPortOpen(int port)
        {
            try
            {
                using (TcpClient client = new TcpClient())
                {
                    IAsyncResult res = client.BeginConnect("127.0.0.1", port, null, null);
                    bool ok = res.AsyncWaitHandle.WaitOne(TimeSpan.FromMilliseconds(250));
                    if (!ok) return false;
                    client.EndConnect(res);
                    return true;
                }
            }
            catch
            {
                return false;
            }
        }

        private static bool WaitForPort(int port, int timeoutMs)
        {
            Stopwatch sw = Stopwatch.StartNew();
            while (sw.ElapsedMilliseconds < timeoutMs)
            {
                if (IsPortOpen(port)) return true;
                Thread.Sleep(400);
            }
            return false;
        }

        private static void KillProcessTree(Process proc)
        {
            if (proc == null) return;
            try
            {
                if (!proc.HasExited)
                {
                    ProcessStartInfo killPsi = new ProcessStartInfo();
                    killPsi.FileName = "taskkill";
                    killPsi.Arguments = string.Format("/PID {0} /T /F", proc.Id);
                    killPsi.CreateNoWindow = true;
                    killPsi.UseShellExecute = false;
                    Process kp = Process.Start(killPsi);
                    if (kp != null) kp.WaitForExit(3000);
                }
            }
            catch { }
        }

        private static Icon CreateElisTrayIcon()
        {
            Bitmap bmp = new Bitmap(32, 32);
            using (Graphics g = Graphics.FromImage(bmp))
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.Clear(Color.Transparent);
                using (SolidBrush bg = new SolidBrush(Color.FromArgb(15, 23, 42)))
                {
                    g.FillEllipse(bg, 1, 1, 30, 30);
                }
                using (Pen outerPen = new Pen(Color.FromArgb(245, 158, 11), 2.5f))
                {
                    g.DrawArc(outerPen, 4, 4, 24, 24, -40, 290);
                }
                using (Pen innerPen = new Pen(Color.FromArgb(56, 189, 248), 2f))
                {
                    g.DrawEllipse(innerPen, 9, 9, 14, 14);
                }
                using (SolidBrush core = new SolidBrush(Color.FromArgb(251, 191, 36)))
                {
                    g.FillEllipse(core, 13, 13, 6, 6);
                }
            }
            return Icon.FromHandle(bmp.GetHicon());
        }
    }
}
