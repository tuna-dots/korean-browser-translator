using System.Diagnostics;

var root = AppContext.BaseDirectory;
var start = new ProcessStartInfo(Path.Combine(root, "node.exe")) {
    UseShellExecute = false, CreateNoWindow = true,
    RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
    WorkingDirectory = root
};
start.ArgumentList.Add(Path.Combine(root, "host", "index.mjs"));
foreach (var arg in args) start.ArgumentList.Add(arg);
try {
    using var child = Process.Start(start)!;
    var input = Console.OpenStandardInput();
    var output = Console.OpenStandardOutput();
    var error = Console.OpenStandardError();
    var inputTask = Task.Run(async () => {
        try { await input.CopyToAsync(child.StandardInput.BaseStream); child.StandardInput.Close(); }
        catch { if (!child.HasExited) child.Kill(true); }
    });
    var outputTask = child.StandardOutput.BaseStream.CopyToAsync(output);
    var errorTask = child.StandardError.BaseStream.CopyToAsync(error);
    await child.WaitForExitAsync();
    await Task.WhenAll(outputTask, errorTask);
    Environment.ExitCode = child.ExitCode;
} catch { Environment.ExitCode = 1; }
