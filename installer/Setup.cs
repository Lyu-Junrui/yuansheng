using System;
using System.IO;
using System.Windows.Forms;

[assembly: System.Reflection.AssemblyTitle("原声转写安装程序")]
[assembly: System.Reflection.AssemblyProduct("原声转写")]
[assembly: System.Reflection.AssemblyVersion("1.0.0.0")]

internal static class Setup
{
    [STAThread]
    private static int Main(string[] args)
    {
        bool silent = Array.Exists(args, arg => String.Equals(arg, "/S", StringComparison.OrdinalIgnoreCase));
        Application.EnableVisualStyles();
        try
        {
            using (var bundle = new Bundle(Application.ExecutablePath))
            {
                if (!silent && MessageBox.Show(
                    "将为当前用户安装原声转写及离线模型，约占用 3.3 GB 磁盘空间。\n\n安装目录：\n" +
                    Registration.InstallFolder + "\n\n请先关闭正在运行的原声转写。",
                    "安装原声转写", MessageBoxButtons.OKCancel, MessageBoxIcon.Information) != DialogResult.OK)
                    return 2;

                Action<Action<int>> install = progress => Desktop.WithLock("install", () => Install(bundle, progress));
                if (silent) install(_ => {});
                else Desktop.ShowProgress("安装原声转写", "正在安装应用和离线转写模型…", install);
            }
            if (!silent && MessageBox.Show("安装完成。现在打开原声转写吗？", "安装原声转写",
                MessageBoxButtons.YesNo, MessageBoxIcon.Information) == DialogResult.Yes)
                Desktop.WithLock("install", () => Desktop.StartApp(Registration.InstallFolder));
            return 0;
        }
        catch (Exception error)
        {
            if (silent) Console.Error.WriteLine(error);
            else MessageBox.Show(error.Message, "原声转写安装失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    private static void Install(Bundle bundle, Action<int> progress)
    {
        string destination = Registration.InstallFolder;
        string staging = destination + ".installing";
        string previous = destination + ".previous";
        if (Directory.Exists(previous))
        {
            if (Directory.Exists(destination)) Directory.Delete(previous, true);
            else Directory.Move(previous, destination);
        }
        if (Directory.Exists(staging)) Directory.Delete(staging, true);
        bool updating = Directory.Exists(destination);
        string marker = Path.Combine(destination, ".complete");
        if (File.Exists(marker) && File.ReadAllText(marker) == bundle.Version && File.Exists(Registration.LauncherPath))
        {
            Registration.Register(bundle.PayloadSize);
            return;
        }

        var drive = new DriveInfo(Path.GetPathRoot(destination));
        if (drive.AvailableFreeSpace < bundle.PayloadSize)
            throw new IOException("磁盘空间不足。请释放至少 " +
                Math.Ceiling(bundle.PayloadSize / 100000000.0) / 10 + " GB 空间后重试。");
        Desktop.EnsureAppClosed(destination);
        try
        {
            Directory.CreateDirectory(staging);
            bundle.Extract(staging, progress);
            File.WriteAllText(Path.Combine(staging, ".complete"), bundle.Version);
            if (updating) Directory.Move(destination, previous);
            try
            {
                Directory.Move(staging, destination);
            }
            catch
            {
                if (updating) Directory.Move(previous, destination);
                throw;
            }
            try
            {
                Registration.Register(bundle.PayloadSize);
            }
            catch
            {
                Directory.Move(destination, staging);
                if (updating) Directory.Move(previous, destination);
                else Registration.Remove();
                throw;
            }
            if (updating) Directory.Delete(previous, true);
        }
        finally
        {
            if (Directory.Exists(staging)) Directory.Delete(staging, true);
        }
    }
}
