using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace AppHubLauncher
{
    internal static class Program
    {
        private const string HubDir = @"F:\App-Hub";
        private const string ServerScript = @"F:\App-Hub\server.js";
        private const int DefaultPort = 8088;

        private const uint CREATE_NO_WINDOW = 0x08000000;
        private const uint CREATE_NEW_PROCESS_GROUP = 0x00000200;

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct STARTUPINFO
        {
            public int cb;
            public string lpReserved;
            public string lpDesktop;
            public string lpTitle;
            public int dwX;
            public int dwY;
            public int dwXSize;
            public int dwYSize;
            public int dwXCountChars;
            public int dwYCountChars;
            public int dwFillAttribute;
            public int dwFlags;
            public short wShowWindow;
            public short cbReserved2;
            public IntPtr lpReserved2;
            public IntPtr hStdInput;
            public IntPtr hStdOutput;
            public IntPtr hStdError;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct PROCESS_INFORMATION
        {
            public IntPtr hProcess;
            public IntPtr hThread;
            public int dwProcessId;
            public int dwThreadId;
        }

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool CreateProcess(
            string lpApplicationName,
            string lpCommandLine,
            IntPtr lpProcessAttributes,
            IntPtr lpThreadAttributes,
            bool bInheritHandles,
            uint dwCreationFlags,
            IntPtr lpEnvironment,
            string lpCurrentDirectory,
            ref STARTUPINFO lpStartupInfo,
            out PROCESS_INFORMATION lpProcessInformation
        );

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr hObject);

        [STAThread]
        private static void Main(string[] args)
        {
            bool startAll = false;
            bool noBrowser = false;
            int port = DefaultPort;

            for (int i = 0; i < args.Length; i++)
            {
                string a = args[i].Trim().ToLowerInvariant();
                if (a == "--start-all" || a == "-startall") startAll = true;
                else if (a == "--no-browser" || a == "-nobrowser") noBrowser = true;
                else if (a == "--port" && i + 1 < args.Length)
                {
                    int parsed;
                    if (int.TryParse(args[i + 1], out parsed) && parsed > 0) port = parsed;
                    i++;
                }
            }

            string healthUrl = "http://127.0.0.1:" + port + "/health";
            string hubUrl = "http://localhost:" + port + "/";

            try
            {
                if (!IsHubOnline(healthUrl))
                {
                    StartHubServer(port);
                    DateTime deadline = DateTime.UtcNow.AddSeconds(12);
                    while (DateTime.UtcNow < deadline)
                    {
                        if (IsHubOnline(healthUrl)) break;
                        Thread.Sleep(200);
                    }
                }

                if (!IsHubOnline(healthUrl))
                {
                    MessageBox.Show(
                        "App Hub did not respond on " + hubUrl + ".\nCheck that Node.js and F:\\App-Hub\\server.js exist.",
                        "App Hub Launcher",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error
                    );
                    return;
                }

                // Auto-register any new webapps added to Volume F:
                PostJson("http://127.0.0.1:" + port + "/api/discover", "{\"addNew\":true}", 4000);

                if (startAll)
                {
                    PostJson("http://127.0.0.1:" + port + "/api/apps/start-all", "{}", 10000);
                }

                if (!noBrowser)
                {
                    Process.Start(new ProcessStartInfo(hubUrl) { UseShellExecute = true });
                }
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "Failed to open App Hub:\n" + ex.Message,
                    "App Hub Launcher",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
            }
        }

        private static bool IsHubOnline(string url)
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
                req.Method = "GET";
                req.Timeout = 1000;
                req.ReadWriteTimeout = 1000;
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                {
                    return (int)resp.StatusCode == 200;
                }
            }
            catch
            {
                return false;
            }
        }

        private static void PostJson(string url, string jsonBody, int timeoutMs)
        {
            try
            {
                byte[] bytes = Encoding.UTF8.GetBytes(jsonBody);
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
                req.Method = "POST";
                req.ContentType = "application/json";
                req.Timeout = timeoutMs;
                req.ReadWriteTimeout = timeoutMs;
                req.ContentLength = bytes.Length;
                using (Stream stream = req.GetRequestStream())
                {
                    stream.Write(bytes, 0, bytes.Length);
                }
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                {
                    // Drain response
                }
            }
            catch
            {
                // Non-fatal
            }
        }

        private static string FindNodeExecutable()
        {
            string[] candidates = new[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Programs\nodejs\node.exe"),
                @"C:\Program Files\nodejs\node.exe",
                @"C:\Program Files (x86)\nodejs\node.exe"
            };

            foreach (string path in candidates)
            {
                if (File.Exists(path)) return path;
            }

            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? string.Empty;
            foreach (string dir in pathEnv.Split(';'))
            {
                if (string.IsNullOrWhiteSpace(dir)) continue;
                try
                {
                    string candidate = Path.Combine(dir.Trim(), "node.exe");
                    if (File.Exists(candidate)) return candidate;
                }
                catch
                {
                    // Ignore malformed PATH entry
                }
            }

            return "node.exe";
        }

        private static void StartHubServer(int port)
        {
            string nodeExe = FindNodeExecutable();
            Environment.SetEnvironmentVariable("PORT", port.ToString());
            Environment.SetEnvironmentVariable("HOST", "127.0.0.1");
            Environment.SetEnvironmentVariable("SCAN_ROOT", @"F:\");

            STARTUPINFO si = new STARTUPINFO();
            si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
            PROCESS_INFORMATION pi;

            string cmdLine = "\"" + nodeExe + "\" \"" + ServerScript + "\"";
            bool ok = CreateProcess(
                null,
                cmdLine,
                IntPtr.Zero,
                IntPtr.Zero,
                false,
                CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP,
                IntPtr.Zero,
                HubDir,
                ref si,
                out pi
            );

            if (!ok)
            {
                int err = Marshal.GetLastWin32Error();
                throw new InvalidOperationException("CreateProcess failed for Node.js (Win32 error " + err + ").");
            }

            CloseHandle(pi.hThread);
            CloseHandle(pi.hProcess);
        }
    }
}
