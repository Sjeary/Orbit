using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Windows.Forms;

static class Setup {
    static void Check(Stream stream, string expected) {
        using (var sha = SHA256.Create()) {
            if (BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "") != expected)
                throw new InvalidDataException("安装内容校验失败");
        }
        stream.Position = 0;
    }
    static void Shortcut(string folder, string name, string exe) {
        Directory.CreateDirectory(folder);
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        dynamic link = shell.CreateShortcut(Path.Combine(folder, name + ".lnk"));
        link.TargetPath = exe;
        link.WorkingDirectory = Path.GetDirectoryName(exe);
        link.Save();
    }
    [STAThread] static int Main(string[] args) {
        bool test = args.Length == 2 && args[0] == "--test-install";
        string root = test ? Path.GetFullPath(args[1]) : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Orbit");
        string target = Path.Combine(root, Release.Version);
        string stage = Path.Combine(root, ".stage-" + Guid.NewGuid().ToString("N"));
        try {
            if (!test && MessageBox.Show("为当前用户安装 Orbit " + Release.Version + "？\n\n" + target +
                "\n\n将保留已安装的其他版本和浏览器资料。请先退出旧版管理端。", "安装 Orbit", MessageBoxButtons.OKCancel) != DialogResult.OK) return 0;
            if (test && !Path.GetFileName(root).StartsWith("Orbit-QA-")) return 5;
            if (Directory.Exists(target)) throw new IOException("这个版本已安装，请从开始菜单打开，或先移走同版本目录。");
            Directory.CreateDirectory(stage);
            using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("bundle")) {
                Check(stream, Payload.Zip);
                using (var zip = new ZipArchive(stream, ZipArchiveMode.Read)) {
                    if (zip.Entries.Count != Release.Files.Count) throw new InvalidDataException();
                    foreach (var file in Release.Files) {
                        var entry = zip.GetEntry(Payload.Prefix + file.Key);
                        if (entry == null) throw new InvalidDataException();
                        string dest = Path.Combine(stage, file.Key);
                        Directory.CreateDirectory(Path.GetDirectoryName(dest));
                        using (var input = entry.Open())
                        using (var output = new FileStream(dest, FileMode.CreateNew, FileAccess.Write)) input.CopyTo(output);
                        using (var installed = File.OpenRead(dest)) Check(installed, file.Value);
                    }
                }
            }
            using (var launch = Assembly.GetExecutingAssembly().GetManifestResourceStream("launcher")) {
                Check(launch, Payload.Launcher);
                using (var output = new FileStream(Path.Combine(stage, "Orbit.exe"), FileMode.CreateNew, FileAccess.Write)) launch.CopyTo(output);
            }
            Directory.Move(stage, target);
            string exe = Path.Combine(target, "Orbit.exe");
            var menu = test ? Path.Combine(root, "Menu") : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Orbit");
            Shortcut(menu, "Orbit " + Release.Version, exe);
            if (!test) {
                Shortcut(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Orbit " + Release.Version, exe);
                if (MessageBox.Show("安装完成。现在启动 Orbit？", "Orbit", MessageBoxButtons.YesNo) == DialogResult.Yes)
                    Process.Start(new ProcessStartInfo(exe) { WorkingDirectory = target, UseShellExecute = false });
            }
            return 0;
        } catch (Exception ex) {
            if (!test) MessageBox.Show("未能完成安装。\n" + ex.Message + "\n请检查安装目录和快捷方式。", "Orbit");
            return 1;
        }
    }
}
