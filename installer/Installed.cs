using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

[assembly: System.Reflection.AssemblyTitle("原声转写")]
[assembly: System.Reflection.AssemblyProduct("原声转写")]
[assembly: System.Reflection.AssemblyVersion("1.0.0.0")]

internal static class Installed
{
    [STAThread]
    private static int Main(string[] args)
    {
        bool silent = Array.Exists(args, arg => String.Equals(arg, "/S", StringComparison.OrdinalIgnoreCase));
        bool uninstalling = args.Length > 0 && args[0] == "/uninstall";
        Application.EnableVisualStyles();
        try
        {
            if (uninstalling)
            {
                if (!silent && MessageBox.Show("确定卸载原声转写？转写记录会保留。请先关闭正在运行的原声转写。",
                    "卸载原声转写", MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK)
                    return 2;
                return RunUninstaller(silent);
            }
            int parentId;
            if (args.Length >= 2 && args[0] == "/remove" && Int32.TryParse(args[1], out parentId))
            {
                uninstalling = true;
                WaitForParent(parentId);
                Desktop.WithLock("install", Uninstall);
                if (!silent) MessageBox.Show("卸载完成。转写记录已保留。", "卸载原声转写",
                    MessageBoxButtons.OK, MessageBoxIcon.Information);
                return 0;
            }

            Desktop.WithLock("install", () => Desktop.StartApp(Registration.InstallFolder));
            return 0;
        }
        catch (Exception error)
        {
            if (silent) Console.Error.WriteLine(error);
            else MessageBox.Show(error.Message, uninstalling ? "原声转写卸载失败" : "原声转写启动失败",
                MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    private static int RunUninstaller(bool silent)
    {
        string folder = Path.GetTempPath();
        string helper = Path.Combine(folder, "Yuansheng-uninstall-" + Guid.NewGuid().ToString("N") + ".exe");
        File.Copy(Application.ExecutablePath, helper);
        int pid;
        using (var current = Process.GetCurrentProcess()) pid = current.Id;
        var info = new ProcessStartInfo(helper, "/remove " + pid + (silent ? " /S" : "")) {
            UseShellExecute = false, WorkingDirectory = folder
        };
        Process.Start(info).Dispose();
        return 0;
    }

    private static void WaitForParent(int id)
    {
        try
        {
            using (var parent = Process.GetProcessById(id))
            {
                if (!parent.WaitForExit(10000)) throw new IOException("卸载程序未能释放安装目录，请重试。");
            }
        }
        catch (ArgumentException) { }
    }

    private static void Uninstall()
    {
        string destination = Registration.InstallFolder;
        string removing = destination + ".removing";
        if (Directory.Exists(removing)) Directory.Delete(removing, true);
        if (Directory.Exists(destination))
        {
            Desktop.EnsureAppClosed(destination);
            Directory.Move(destination, removing);
        }
        Registration.Remove();
        if (Directory.Exists(removing)) Directory.Delete(removing, true);
    }
}
