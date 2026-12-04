using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;

namespace ArtClawFloating {
    sealed partial class FloatingApp {
        Button updateCheck, updateApply;
        TextBlock updateStatus, updateNotes, updateDetail;
        Expander updateDetails;
        bool updateRunning;
        string lastUpdateResult;

        void BuildUpdateControls(StackPanel root) {
            var section = DshField(root, "插件更新");
            var buttons = new StackPanel { Orientation = Orientation.Horizontal };
            updateCheck = Action("检查更新", "检查插件更新", async delegate { await RunUpdate("check"); });
            updateApply = Action("更新", "安装可用的插件更新", async delegate { await RunUpdate("apply"); });
            updateApply.Margin = new Thickness(6, 0, 0, 0);
            updateApply.Visibility = Visibility.Collapsed;
            buttons.Children.Add(updateCheck);
            buttons.Children.Add(updateApply);
            section.Children.Add(buttons);
            updateStatus = DshText("", 11, "Fg");
            updateStatus.Margin = new Thickness(0, 5, 0, 0);
            section.Children.Add(updateStatus);
            updateNotes = DshText("", 10.5, "Dim");
            section.Children.Add(updateNotes);
            updateDetails = new Expander { Header = "来源详情", Margin = new Thickness(0, 4, 0, 0), Visibility = Visibility.Collapsed };
            BindBrush(updateDetails, Control.ForegroundProperty, "Dim");
            updateDetail = DshText("", 10.5, "Dim");
            updateDetails.Content = updateDetail;
            section.Children.Add(updateDetails);
        }

        async Task RunUpdate(string action) {
            if (updateRunning) return;
            updateRunning = true;
            updateCheck.IsEnabled = false;
            updateApply.IsEnabled = false;
            updateStatus.Text = action == "apply" ? "正在下载并校验更新…" : "正在检查更新…";
            try {
                string script = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", "..", "scripts", "bridge.mjs"));
                var start = new ProcessStartInfo("node.exe", "\"" + script + "\" update/" + action) {
                    UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, StandardOutputEncoding = Encoding.UTF8
                };
                start.EnvironmentVariables["ARTCLAW_CODEX_DATA"] = dataDirectory;
                using (var worker = Process.Start(start)) {
                    var output = await worker.StandardOutput.ReadToEndAsync();
                    if (String.IsNullOrWhiteSpace(output)) throw new InvalidOperationException("更新程序没有返回结果");
                    var result = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(output);
                    RenderUpdate(result);
                }
            } catch (Exception cause) {
                updateStatus.Text = "更新失败 · " + cause.Message;
                updateCheck.Content = "重试";
            } finally {
                updateCheck.IsEnabled = true;
                updateApply.IsEnabled = true;
                updateRunning = false;
            }
        }

        bool ShowLastUpdate() {
            if (updateRunning) return true;
            string root = Environment.GetEnvironmentVariable("CODEX_HOME");
            if (String.IsNullOrEmpty(root)) root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".codex");
            try {
                string result = File.ReadAllText(Path.Combine(root, "artclaw-updates", "last-result.json"), Encoding.UTF8);
                if (result == lastUpdateResult) return true;
                lastUpdateResult = result;
                RenderUpdate(new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(result));
                return true;
            } catch (IOException) { } catch (ArgumentException) { }
            return false;
        }

        void RenderUpdate(Dictionary<string, object> result) {
            bool ok = Value.Boolean(result, "ok"), newer = Value.Boolean(result, "newer"), applied = Value.Boolean(result, "applied");
            string latest = Value.Text(result, "latest"), current = Value.Text(result, "current");
            updateStatus.Text = !ok ? "更新失败 · " + Value.Text(result, "reason") :
                applied ? "已更新到 " + current : newer ? "有新版本 " + latest : "已是最新版本 " + current;
            updateCheck.Content = ok ? "检查更新" : "重试";
            if (ok) updateApply.Visibility = newer && !applied ? Visibility.Visible : Visibility.Collapsed;
            else if (Value.Text(result, "reason") == "checksum") updateApply.Visibility = Visibility.Collapsed;
            updateNotes.Text = newer ? Value.Text(result, "notes") : "";
            updateDetail.Text = Value.Text(result, "detail");
            updateDetails.Visibility = updateDetail.Text == "" ? Visibility.Collapsed : Visibility.Visible;
        }
    }
}
