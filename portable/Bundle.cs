using System;
using System.IO;
using System.Text;

internal sealed class Bundle : IDisposable
{
    private const int FooterSize = 32;
    private readonly BinaryReader payload;
    private readonly long start;
    private readonly long end;

    public string Version { get; private set; }
    public long PayloadSize { get { return end - start; } }

    public Bundle(string filename)
    {
        payload = new BinaryReader(File.OpenRead(filename), new UTF8Encoding(false, true));
        try
        {
            Stream image = payload.BaseStream;
            end = image.Length - FooterSize;
            if (end < 4) throw InvalidBundle();
            image.Position = end;
            if (Encoding.ASCII.GetString(payload.ReadBytes(8)) != "YSBNDL01") throw InvalidBundle();
            start = payload.ReadInt64();
            if (start <= 0 || start > end - 4) throw InvalidBundle();
            Version = new Guid(payload.ReadBytes(16)).ToString("N");
        }
        catch
        {
            payload.Dispose();
            throw;
        }
    }

    public void Extract(string folder, Action<int> progress)
    {
        Stream image = payload.BaseStream;
        image.Position = start;
        int count = payload.ReadInt32();
        if (count < 1 || count > 2000) throw InvalidBundle();

        string prefix = Path.GetFullPath(folder) + Path.DirectorySeparatorChar;
        byte[] buffer = new byte[1024 * 1024];
        int previous = -1;
        for (int index = 0; index < count; index++)
        {
            if (end - image.Position < 10) throw InvalidBundle();
            int pathLength = payload.ReadUInt16();
            long remaining = payload.ReadInt64();
            if (pathLength == 0 || pathLength > end - image.Position) throw InvalidBundle();
            string relative = new UTF8Encoding(false, true).GetString(payload.ReadBytes(pathLength));
            string target = Path.GetFullPath(Path.Combine(folder, relative));
            if (Path.IsPathRooted(relative) || relative.IndexOf(':') >= 0 ||
                !target.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) ||
                remaining < 0 || remaining > end - image.Position)
                throw InvalidBundle();

            Directory.CreateDirectory(Path.GetDirectoryName(target));
            using (var output = new FileStream(target, FileMode.CreateNew, FileAccess.Write, FileShare.None, buffer.Length))
            {
                while (remaining > 0)
                {
                    int read = image.Read(buffer, 0, (int)Math.Min(remaining, buffer.Length));
                    if (read == 0) throw new EndOfStreamException();
                    output.Write(buffer, 0, read);
                    remaining -= read;
                    int percent = (int)((image.Position - start) * 100 / PayloadSize);
                    if (percent != previous)
                    {
                        progress(percent);
                        previous = percent;
                    }
                }
            }
        }
        if (image.Position != end) throw InvalidBundle();
        progress(100);
    }

    private static InvalidDataException InvalidBundle()
    {
        return new InvalidDataException("安装包或便携包内容无效，请重新复制 EXE。");
    }

    public void Dispose()
    {
        payload.Dispose();
    }
}
