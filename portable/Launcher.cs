using System;
using System.IO;
using System.Windows.Forms;

[assembly: System.Reflection.AssemblyTitle("原声转写便携版")]
[assembly: System.Reflection.AssemblyProduct("原声转写")]
[assembly: System.Reflection.AssemblyVersion("1.0.0.0")]

internal static class Launcher
{
    [STAThread]
    private static int Main()
    {
        Application.EnableVisualStyles();
        try
        {
            using (var bundle = new Bundle(Application.ExecutablePath))
            {
                string cache = Path.Combine(Desktop.UserRoot, "Runtime", bundle.Version);
                if (!Ready(cache))
                {
                    Desktop.ShowProgress(Desktop.ProductName, "首次启动，正在展开本地模型和运行组件…", progress =>
                        Desktop.WithLock(bundle.Version, () => Prepare(bundle, cache, progress)));
                }
                Desktop.StartApp(cache);
            }
            return 0;
        }
        catch (Exception error)
        {
            MessageBox.Show(error.Message, "原声转写启动失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    private static bool Ready(string folder)
    {
        return File.Exists(Path.Combine(folder, ".complete")) &&
            File.Exists(Path.Combine(folder, "electron", "electron.exe")) &&
            File.Exists(Path.Combine(folder, "app", ".asr", "models", "Qwen3-ASR-1.7B-Q8_0.gguf"));
    }

    private static void Prepare(Bundle bundle, string cache, Action<int> progress)
    {
        if (Ready(cache)) return;
        string staging = cache + ".unpacking";
        if (Directory.Exists(staging)) Directory.Delete(staging, true);
        Directory.CreateDirectory(staging);
        try
        {
            bundle.Extract(staging, progress);
            File.WriteAllText(Path.Combine(staging, ".complete"), bundle.Version);
            if (Directory.Exists(cache)) Directory.Delete(cache, true);
            Directory.Move(staging, cache);
        }
        finally
        {
            if (Directory.Exists(staging)) Directory.Delete(staging, true);
        }
    }
}
