using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Windows.Forms;

internal static class Desktop
{
    public const string ProductName = "原声转写";

    public static string UserRoot
    {
        get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Yuansheng"); }
    }

    public static void StartApp(string runtime)
    {
        string app = Path.Combine(runtime, "app");
        var info = new ProcessStartInfo(Path.Combine(runtime, "electron", "electron.exe"), "\"" + app + "\"") {
            UseShellExecute = false, WorkingDirectory = app
        };
        info.EnvironmentVariables["YUANSHENG_ASR_DIR"] = Path.Combine(app, ".asr");
        info.EnvironmentVariables["YUANSHENG_PROFILE"] = Path.Combine(UserRoot, "Profile");
        if (String.IsNullOrWhiteSpace(info.EnvironmentVariables["YUANSHENG_DEVICE"]))
            info.EnvironmentVariables["YUANSHENG_DEVICE"] = "auto";
        Process.Start(info).Dispose();
    }

    public static void EnsureAppClosed(string runtime)
    {
        string electron = Path.Combine(runtime, "electron", "electron.exe");
        if (!File.Exists(electron)) return;
        try
        {
            using (File.Open(electron, FileMode.Open, FileAccess.ReadWrite, FileShare.None)) { }
        }
        catch (IOException error)
        {
            throw new IOException("请先关闭正在运行的原声转写，再重试。", error);
        }
    }

    public static void WithLock(string name, Action action)
    {
        using (var mutex = new Mutex(false, @"Local\Yuansheng-" + name))
        {
            try { mutex.WaitOne(); }
            catch (AbandonedMutexException) { }
            try { action(); }
            finally { mutex.ReleaseMutex(); }
        }
    }

    public static void ShowProgress(string title, string message, Action<Action<int>> action)
    {
        Exception failure = null;
        bool completed = false;
        using (var dialog = new Form {
            Text = title, ClientSize = new Size(400, 90), StartPosition = FormStartPosition.CenterScreen,
            FormBorderStyle = FormBorderStyle.FixedDialog, ControlBox = false, AutoScaleMode = AutoScaleMode.Font
        })
        using (var worker = new BackgroundWorker { WorkerReportsProgress = true })
        {
            var label = new Label { Text = message, Left = 20, Top = 16, Width = 360, Height = 32 };
            var bar = new ProgressBar { Left = 20, Top = 54, Width = 360, Height = 16 };
            dialog.Controls.AddRange(new Control[] { label, bar });
            dialog.FormClosing += (sender, args) => args.Cancel = !completed;
            worker.DoWork += delegate { action(worker.ReportProgress); };
            worker.ProgressChanged += (sender, args) => bar.Value = args.ProgressPercentage;
            worker.RunWorkerCompleted += (sender, args) => {
                failure = args.Error;
                completed = true;
                dialog.Close();
            };
            dialog.Shown += delegate { worker.RunWorkerAsync(); };
            dialog.ShowDialog();
        }
        if (failure != null) throw failure;
    }
}
