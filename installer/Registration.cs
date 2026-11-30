using System;
using System.IO;
using System.Runtime.InteropServices;
using Microsoft.Win32;

internal static class Registration
{
    private const string KeyPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\Yuansheng";
    private const string Executable = "Yuansheng.exe";
    private static string Shortcut
    {
        get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), Desktop.ProductName + ".lnk"); }
    }

    public static string InstallFolder { get { return Path.Combine(Desktop.UserRoot, "Installed"); } }
    public static string LauncherPath { get { return Path.Combine(InstallFolder, Executable); } }

    public static void Register(long bytes)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(Shortcut));
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true));
        try
        {
            dynamic link = shell.CreateShortcut(Shortcut);
            try
            {
                link.TargetPath = LauncherPath;
                link.WorkingDirectory = InstallFolder;
                link.IconLocation = Path.Combine(InstallFolder, "electron", "electron.exe") + ",0";
                link.Description = Desktop.ProductName;
                link.Save();
            }
            finally { Marshal.FinalReleaseComObject(link); }
        }
        finally { Marshal.FinalReleaseComObject(shell); }

        using (var entry = Registry.CurrentUser.CreateSubKey(KeyPath))
        {
            string command = "\"" + LauncherPath + "\" /uninstall";
            entry.SetValue("DisplayName", Desktop.ProductName);
            entry.SetValue("DisplayVersion", typeof(Registration).Assembly.GetName().Version.ToString(3));
            entry.SetValue("DisplayIcon", Path.Combine(InstallFolder, "electron", "electron.exe"));
            entry.SetValue("InstallLocation", InstallFolder);
            entry.SetValue("UninstallString", command);
            entry.SetValue("QuietUninstallString", command + " /S");
            entry.SetValue("EstimatedSize", (int)Math.Min(Int32.MaxValue, (bytes + 1023) / 1024));
            entry.SetValue("NoModify", 1);
            entry.SetValue("NoRepair", 1);
        }
    }

    public static void Remove()
    {
        File.Delete(Shortcut);
        Registry.CurrentUser.DeleteSubKeyTree(KeyPath, false);
    }
}
