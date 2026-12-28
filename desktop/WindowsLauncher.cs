using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Windows.Forms;

// 独立窗口关闭后保留陪读。托盘与本机服务通过私有管道通信，不新增网络控制接口。
internal static class WindowsLauncher
{
    const string Title = "绘本搭子";
    static readonly bool Headless = Environment.GetEnvironmentVariable("STUDIO_NO_BROWSER") == "1";
    static readonly string UpdateReceipt = Environment.GetEnvironmentVariable("STUDIO_UPDATE_RETURN") ?? "";
    static readonly bool FirstStart = UpdateReceipt.StartsWith(".studio-update-") && !UpdateReceipt.EndsWith("-failed");

    static void Warn(string message)
    {
        if (!Headless) MessageBox.Show(message, Title, MessageBoxButtons.OK, MessageBoxIcon.Warning);
    }

    [STAThread]
    static int Main()
    {
        var root = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "resources");
        var node = Path.Combine(root, "runtime", "node.exe");
        if (!File.Exists(node) || !File.Exists(Path.Combine(root, "desktop", "windows.mjs")))
        {
            Warn("请先完整解压绘本搭子，再从解压后的文件夹中双击打开。");
            return 1;
        }
        var start = new ProcessStartInfo(node, @"desktop\windows.mjs --tray") {
            WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8
        };
        start.EnvironmentVariables["PATH"] = Path.GetDirectoryName(node) + ";" + start.EnvironmentVariables["PATH"];
        start.EnvironmentVariables.Remove("NODE_OPTIONS");
        start.EnvironmentVariables.Remove("NODE_PATH");
        start.EnvironmentVariables["NODE_USE_ENV_PROXY"] = "1";
        try
        {
            using (var server = Process.Start(start))
            {
                server.BeginErrorReadLine();
                try
                {
                    var line = server.StandardOutput.ReadLineAsync();
                    string state = line.Wait(30000) ? line.Result : null;
                    if (state == "reused") return 0;
                    if (state != "ready") {
                        if (!FirstStart) Warn("无法启动绘本搭子。请检查是否有其他应用占用了工作台端口，或重新解压后再试。");
                        return 1;
                    }
                    if (Headless) Console.ReadLine();
                    else RunTray(server);
                    return 0;
                }
                finally
                {
                    if (!server.HasExited) server.StandardInput.Close();
                    server.WaitForExit(5000);
                }
            }
        }
        catch (Exception)
        {
            if (!FirstStart) Warn("本机服务没有正常运行。请完整解压后重新打开绘本搭子。");
            return 1;
        }
    }

    static void RunTray(Process server)
    {
        Application.EnableVisualStyles();
        using (var icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath))
        using (var menu = new ContextMenuStrip())
        using (var tray = new NotifyIcon { Icon = icon, Text = Title, ContextMenuStrip = menu })
        using (var watch = new Timer { Interval = 1000 })
        {
            EventHandler open = delegate {
                try { if (!server.HasExited) server.StandardInput.WriteLine("open"); }
                catch (IOException) { Warn("暂时无法打开工作台，请重新启动绘本搭子。"); }
            };
            menu.Items.Add("打开绘本搭子", null, open);
            menu.Items.Add("退出绘本搭子", null, delegate {
                if (MessageBox.Show("退出会中断备课和手机陪读。请先确认讲稿和笔记已保存。现在退出吗？", Title,
                    MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) == DialogResult.Yes)
                    Application.ExitThread();
            });
            tray.DoubleClick += open;
            tray.Visible = true;
            watch.Tick += delegate {
                if (!server.HasExited) return;
                watch.Stop();
                if (server.ExitCode != 42) Warn("绘本搭子已停止运行。请重新打开应用。");
                Application.ExitThread();
            };
            watch.Start();
            Application.Run();
        }
    }
}
