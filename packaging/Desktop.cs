using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Security.Cryptography;
using System.Windows.Forms;

// Only run the exact application and runtime shipped with this launcher.
static class Desktop {
    static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;
    static Process server;
    static NotifyIcon tray;
    static bool ready, quitting, smoke;
    static int result = 1;
    static void CheckFiles() {
        using (var sha = SHA256.Create()) {
            foreach (var item in Release.Files) {
                var file = Path.Combine(Root, item.Key);
                for (string current = file; current.Length >= Root.Length; current = Path.GetDirectoryName(current))
                    if ((File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0) throw new InvalidDataException();
                using (var stream = File.OpenRead(file)) {
                    if (BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "") != item.Value)
                        throw new InvalidDataException();
                }
            }
        }
    }
    static void Tell(string message) {
        if (!smoke) MessageBox.Show(message, "Orbit", MessageBoxButtons.OK, MessageBoxIcon.Information);
    }
    static void Send(string text) {
        if (!ready || server.HasExited) return;
        try { server.StandardInput.WriteLine(text); }
        catch (IOException) { Tell("本机服务已断开，请重新启动 Orbit。"); }
    }
    static void Open(object sender, EventArgs e) { Send("open"); }
    static void Receive(string line) {
        if (line == "ready") {
            ready = true;
            Send(smoke ? "status" : "open");
        } else if (line.StartsWith("running ")) {
            tray.Text = "Orbit " + Release.Version + " · 运行中 " + line.Substring(8);
            if (smoke && line == "running 0") { quitting = true; Send("stop"); }
        } else if (line == "busy") {
            quitting = false;
            Tell("管理端正在处理请求或有工作环境在运行。请先关闭对应窗口，稍后重试。");
        } else if (line == "unavailable") Tell("未能打开管理页。请检查 Chrome 或 Edge 的安装和数字签名。");
    }
    [STAThread] static int Main(string[] args) {
        smoke = Array.IndexOf(args, "--smoke") >= 0;
        try {
            CheckFiles();
            if (smoke && String.IsNullOrEmpty(Environment.GetEnvironmentVariable("ORBIT_HOME"))) return 2;
            Application.EnableVisualStyles();
            var info = new ProcessStartInfo(Path.Combine(Root, "runtime", "node.exe"), "server.mjs --desktop");
            if (Array.IndexOf(args, "--restore-previous") >= 0) info.Arguments += " --restore-previous";
            info.WorkingDirectory = Path.Combine(Root, "app");
            info.UseShellExecute = false;
            info.CreateNoWindow = true;
            info.RedirectStandardInput = info.RedirectStandardOutput = info.RedirectStandardError = true;
            foreach (var key in new[] { "NODE_OPTIONS", "NODE_PATH", "NODE_EXTRA_CA_CERTS", "NODE_TLS_REJECT_UNAUTHORIZED" })
                info.EnvironmentVariables.Remove(key);
            using (var sync = new Control())
            using (var menu = new ContextMenuStrip())
            using (tray = new NotifyIcon())
            using (var timer = new Timer())
            using (server = new Process()) {
                sync.CreateControl();
                menu.Items.Add("打开工作环境", null, Open);
                menu.Items.Add("查看已安装版本", null, delegate {
                    Process.Start(new ProcessStartInfo(Path.GetDirectoryName(Root.TrimEnd('\\'))) { UseShellExecute = true });
                });
                menu.Items.Add("退出 Orbit", null, delegate { quitting = true; Send("stop"); });
                tray.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                tray.Text = "Orbit " + Release.Version;
                tray.ContextMenuStrip = menu;
                tray.DoubleClick += Open;
                tray.Visible = true;
                server.StartInfo = info;
                server.SynchronizingObject = sync;
                server.EnableRaisingEvents = true;
                server.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e) {
                    if (e.Data != null) Receive(e.Data);
                };
                server.ErrorDataReceived += delegate { };
                server.Exited += delegate {
                    if (ready && quitting && server.ExitCode == 0) result = 0;
                    else if (!smoke && server.ExitCode == 42) {
                        if (MessageBox.Show("主配置无法读取。已找到并验证上一版配置。请先关闭所有工作环境。恢复会保留损坏原件，但可能丢失最近一次设置，网络和浏览器偏好也可能变化。恢复后请先核对。继续吗？", "Orbit 配置恢复", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) == DialogResult.Yes)
                            Process.Start(new ProcessStartInfo(Application.ExecutablePath, "--restore-previous") { UseShellExecute = false });
                    } else Tell("服务未能启动或意外退出。请检查是否已打开另一版本，以及本机配置是否完好。可用同目录的启动脚本查看详细提示。");
                    Application.ExitThread();
                };
                server.Start();
                server.BeginOutputReadLine();
                server.BeginErrorReadLine();
                timer.Interval = 15000;
                timer.Tick += delegate { Send("status"); };
                timer.Start();
                Application.Run();
                tray.Visible = false;
            }
            return result;
        } catch (Exception) {
            Tell("桌面程序无法启动。请确认安装文件完整、目录可读，并从可信的完整安装包重新安装。");
            return 3;
        }
    }
}
