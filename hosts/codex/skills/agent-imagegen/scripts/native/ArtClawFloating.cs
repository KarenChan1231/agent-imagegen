using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using System.Windows.Threading;

namespace ArtClawFloating
{
    static class Native
    {
        [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
        [StructLayout(LayoutKind.Sequential)] public struct MonitorInfo { public int Size; public Rect Monitor, Work; public uint Flags; }
        [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr handle, out Rect rect);
        [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr handle, out uint processId);
        [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr handle);
        [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr handle);
        [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr handle);
        [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr handle, IntPtr after, int left, int top, int width, int height, uint flags);
        [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr handle);
        [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr handle, uint flags);
        [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);
        [DllImport("user32.dll", SetLastError = true)] public static extern bool RegisterHotKey(IntPtr handle, int id, uint modifiers, uint key);
        [DllImport("user32.dll")] public static extern bool UnregisterHotKey(IntPtr handle, int id);
        [DllImport("user32.dll")] public static extern bool DestroyIcon(IntPtr handle);

        public static bool IsCodex(IntPtr handle)
        {
            if (handle == IntPtr.Zero) return false;
            uint processId;
            GetWindowThreadProcessId(handle, out processId);
            try {
                string name = Process.GetProcessById((int)processId).ProcessName;
                return name.Equals("ChatGPT", StringComparison.OrdinalIgnoreCase) || name.Equals("Codex", StringComparison.OrdinalIgnoreCase);
            } catch { return false; }
        }

        public static IntPtr FindCodex()
        {
            IntPtr foreground = GetForegroundWindow();
            if (IsCodex(foreground)) return foreground;
            foreach (string name in new string[] { "ChatGPT", "Codex" }) {
                foreach (Process process in Process.GetProcessesByName(name)) {
                    IntPtr handle = process.MainWindowHandle;
                    if (handle != IntPtr.Zero && IsWindowVisible(handle)) return handle;
                }
            }
            return IntPtr.Zero;
        }
    }

    sealed class Api : IDisposable
    {
        readonly string dataDirectory;
        readonly HttpClient client = new HttpClient(new HttpClientHandler { UseProxy = false, AllowAutoRedirect = false });
        readonly HttpClient providerClient = new HttpClient(new HttpClientHandler { UseProxy = false, AllowAutoRedirect = false });
        readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 48 * 1024 * 1024 };

        public Api(string directory) { dataDirectory = directory; client.Timeout = TimeSpan.FromSeconds(4); providerClient.Timeout = TimeSpan.FromSeconds(70); }
        public Dictionary<string, object> Read(string file) { return json.Deserialize<Dictionary<string, object>>(File.ReadAllText(System.IO.Path.Combine(dataDirectory, file), Encoding.UTF8)); }
        public void Write(string file, object value) {
            string path = System.IO.Path.Combine(dataDirectory, file);
            string temporary = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
            File.WriteAllText(temporary, json.Serialize(value), new UTF8Encoding(false));
            if (File.Exists(path)) File.Replace(temporary, path, null); else File.Move(temporary, path);
        }
        public async Task<Dictionary<string, object>> Call(string method, object input, bool codex)
        {
            Dictionary<string, object> runtime = Read("runtime.json");
            Uri origin = new Uri(Value.Text(runtime, "origin"));
            if (origin.Scheme != "http" || origin.Host != "127.0.0.1" || origin.AbsolutePath != "/") throw new InvalidOperationException("本地服务地址无效");
            using (HttpRequestMessage request = new HttpRequestMessage(HttpMethod.Post, new Uri(origin, (codex ? "/api/codex/" : "/artclaw-imagegen/api/") + method))) {
                request.Headers.Add("x-artclaw-local", Value.Text(runtime, "token"));
                request.Content = new StringContent(json.Serialize(input), Encoding.UTF8, "application/json");
                using (HttpResponseMessage response = await (method == "mori" ? providerClient : client).SendAsync(request)) {
                    Dictionary<string, object> envelope = json.Deserialize<Dictionary<string, object>>(await response.Content.ReadAsStringAsync());
                    if (!Value.Boolean(envelope, "ok")) throw new InvalidOperationException(Value.Text(Value.Map(envelope, "error"), "message"));
                    return Value.Map(envelope, "value");
                }
            }
        }
        public void Dispose() { client.Dispose(); providerClient.Dispose(); }
    }

    static class Value
    {
        public static Dictionary<string, object> Map(object value) { return value as Dictionary<string, object> ?? new Dictionary<string, object>(); }
        public static Dictionary<string, object> Map(Dictionary<string, object> value, string key) { return Map(Get(value, key)); }
        public static object Get(Dictionary<string, object> value, string key) { object result; return value != null && value.TryGetValue(key, out result) ? result : null; }
        public static string Text(Dictionary<string, object> value, string key) { return Convert.ToString(Get(value, key), CultureInfo.InvariantCulture) ?? ""; }
        public static bool Boolean(Dictionary<string, object> value, string key) { return Get(value, key) is bool && (bool)Get(value, key); }
        public static double Number(Dictionary<string, object> value, string key, double fallback) { double result; return Double.TryParse(Text(value, key), NumberStyles.Float, CultureInfo.InvariantCulture, out result) ? result : fallback; }
        public static List<object> List(Dictionary<string, object> value, string key) { IEnumerable items = Get(value, key) as IEnumerable; List<object> result = new List<object>(); if (items != null && !(items is string)) foreach (object item in items) result.Add(item); return result; }
        public static bool Contains(List<object> items, string value) { return items.Exists(item => Convert.ToString(item) == value); }
    }

    sealed partial class FloatingApp : Application
    {
        readonly string dataDirectory;
        readonly Api api;
        readonly Window badge;
        readonly Window panel;
        readonly SemaphoreSlim mutations = new SemaphoreSlim(1, 1);
        readonly DispatcherTimer tracking = new DispatcherTimer();
        readonly DispatcherTimer polling = new DispatcherTimer();
        readonly Dictionary<string, List<Button>> groups = new Dictionary<string, List<Button>>();
        readonly List<Dictionary<string, object>> models = new List<Dictionary<string, object>>();
        Dictionary<string, object> state = new Dictionary<string, object>();
        Dictionary<string, object> snapshot = new Dictionary<string, object>();
        string session;
        string requestId;
        bool rendering;
        bool refreshing;
        bool panelOpen;
        bool dragging;
        bool pressed;
        bool shuttingDown;
        bool preview;
        bool popupMode;
        bool hotkeyRegistered;
        bool testMode;
        string hotkeyError = "";
        string hotkey = "Ctrl+Alt+I";
        HwndSource shortcutSource;
        System.Windows.Forms.NotifyIcon tray;
        const int ShortcutId = 0x4152;
        int revision;
        int pending;
        Point dragStart;
        double startLeft, startTop;
        double offsetRight = 36, offsetBottom = 112;
        IntPtr target;
        IntPtr badgeHandle;
        IntPtr panelHandle;
        Border badgeSurface;
        TextBlock badgeSummary, badgeProgress, description, cost, balance, error;
        Ellipse statusDot;
        ComboBox modelPicker;
        TextBox budget;
        Button adoptBudget;
        const string GlobalProfile = "artclaw-global";

        const string ThemeMarkup = @"<ResourceDictionary xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation' xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml'>
          <Style x:Key='ScrollPageArea' TargetType='RepeatButton'><Setter Property='Focusable' Value='False'/><Setter Property='Template'><Setter.Value><ControlTemplate TargetType='RepeatButton'><Border Background='Transparent'/></ControlTemplate></Setter.Value></Setter></Style>
          <Style x:Key='ScrollGrip' TargetType='Thumb'>
            <Setter Property='Background' Value='#4B6080'/><Setter Property='MinHeight' Value='24'/><Setter Property='Template'><Setter.Value><ControlTemplate TargetType='Thumb'><Border x:Name='Grip' Width='4' Background='{TemplateBinding Background}' CornerRadius='2' Margin='2,1'/><ControlTemplate.Triggers><Trigger Property='IsMouseOver' Value='True'><Setter TargetName='Grip' Property='Background' Value='#8AA6CE'/></Trigger><Trigger Property='IsDragging' Value='True'><Setter TargetName='Grip' Property='Background' Value='#AAC8F2'/></Trigger></ControlTemplate.Triggers></ControlTemplate></Setter.Value></Setter>
          </Style>
          <Style x:Key='ArtClawScrollBar' TargetType='ScrollBar'>
            <Setter Property='Width' Value='8'/><Setter Property='MinWidth' Value='8'/><Setter Property='Background' Value='Transparent'/><Setter Property='Margin' Value='1,4,1,4'/><Setter Property='Template'><Setter.Value><ControlTemplate TargetType='ScrollBar'>
              <Grid Background='Transparent'><Track x:Name='PART_Track' Orientation='Vertical' IsDirectionReversed='True' Minimum='{TemplateBinding Minimum}' Maximum='{TemplateBinding Maximum}' ViewportSize='{TemplateBinding ViewportSize}' Value='{Binding Value, Mode=TwoWay, RelativeSource={RelativeSource TemplatedParent}}'>
                <Track.DecreaseRepeatButton><RepeatButton Style='{StaticResource ScrollPageArea}' Command='{x:Static ScrollBar.PageUpCommand}'/></Track.DecreaseRepeatButton>
                <Track.Thumb><Thumb Style='{StaticResource ScrollGrip}'/></Track.Thumb>
                <Track.IncreaseRepeatButton><RepeatButton Style='{StaticResource ScrollPageArea}' Command='{x:Static ScrollBar.PageDownCommand}'/></Track.IncreaseRepeatButton>
              </Track></Grid>
            </ControlTemplate></Setter.Value></Setter>
          </Style>
          <Style TargetType='ScrollBar' BasedOn='{StaticResource ArtClawScrollBar}'/>
          <Style TargetType='ScrollViewer'>
            <Setter Property='Background' Value='Transparent'/><Setter Property='Template'><Setter.Value><ControlTemplate TargetType='ScrollViewer'>
              <Grid Background='{TemplateBinding Background}'><Grid.ColumnDefinitions><ColumnDefinition Width='*'/><ColumnDefinition Width='Auto'/></Grid.ColumnDefinitions>
                <ScrollContentPresenter x:Name='PART_ScrollContentPresenter' Content='{TemplateBinding Content}' ContentTemplate='{TemplateBinding ContentTemplate}' CanContentScroll='{TemplateBinding CanContentScroll}' Margin='{TemplateBinding Padding}'/>
                <ScrollBar x:Name='PART_VerticalScrollBar' Grid.Column='1' Style='{StaticResource ArtClawScrollBar}' Orientation='Vertical' Visibility='{TemplateBinding ComputedVerticalScrollBarVisibility}' Maximum='{TemplateBinding ScrollableHeight}' ViewportSize='{TemplateBinding ViewportHeight}' Value='{Binding VerticalOffset, Mode=OneWay, RelativeSource={RelativeSource TemplatedParent}}'/>
              </Grid>
            </ControlTemplate></Setter.Value></Setter>
          </Style>
          <Style TargetType='Button'>
            <Setter Property='Foreground' Value='#BCCAE3'/><Setter Property='Background' Value='#121D33'/><Setter Property='BorderBrush' Value='#293650'/><Setter Property='BorderThickness' Value='1'/><Setter Property='Padding' Value='9,7'/><Setter Property='FontSize' Value='12'/><Setter Property='Cursor' Value='Hand'/><Setter Property='FocusVisualStyle' Value='{x:Null}'/>
            <Setter Property='Template'><Setter.Value><ControlTemplate TargetType='Button'><Border x:Name='Box' CornerRadius='7' BorderThickness='{TemplateBinding BorderThickness}' BorderBrush='{TemplateBinding BorderBrush}' Background='{TemplateBinding Background}' Padding='{TemplateBinding Padding}'><ContentPresenter HorizontalAlignment='Center' VerticalAlignment='Center'/></Border><ControlTemplate.Triggers><Trigger Property='IsMouseOver' Value='True'><Setter TargetName='Box' Property='BorderBrush' Value='#6B91F4'/></Trigger><Trigger Property='IsKeyboardFocused' Value='True'><Setter TargetName='Box' Property='BorderBrush' Value='#B5CEFF'/><Setter TargetName='Box' Property='BorderThickness' Value='2'/></Trigger><Trigger Property='IsEnabled' Value='False'><Setter TargetName='Box' Property='Opacity' Value='.3'/></Trigger></ControlTemplate.Triggers></ControlTemplate></Setter.Value></Setter>
          </Style>
          <Style TargetType='ComboBox'>
            <Setter Property='Foreground' Value='#F1F5FC'/><Setter Property='Background' Value='#162137'/><Setter Property='BorderBrush' Value='#526582'/><Setter Property='BorderThickness' Value='1'/><Setter Property='FontSize' Value='12'/><Setter Property='MinHeight' Value='34'/><Setter Property='FocusVisualStyle' Value='{x:Null}'/>
            <Setter Property='Template'><Setter.Value><ControlTemplate TargetType='ComboBox'>
              <Border x:Name='Chrome' Background='{TemplateBinding Background}' BorderBrush='{TemplateBinding BorderBrush}' BorderThickness='{TemplateBinding BorderThickness}' CornerRadius='6'>
                <Grid>
                  <ToggleButton Focusable='False' ClickMode='Press' IsChecked='{Binding IsDropDownOpen, Mode=TwoWay, RelativeSource={RelativeSource TemplatedParent}}'>
                    <ToggleButton.Template><ControlTemplate TargetType='ToggleButton'><Border Background='Transparent'><Path Data='M 0 0 L 4 4 L 8 0' Stroke='#DCE7F9' StrokeThickness='1.7' HorizontalAlignment='Right' VerticalAlignment='Center' Margin='0,0,11,0'/></Border></ControlTemplate></ToggleButton.Template>
                  </ToggleButton>
                  <ContentPresenter x:Name='SelectionText' Content='{TemplateBinding SelectionBoxItem}' ContentTemplate='{TemplateBinding SelectionBoxItemTemplate}' ContentTemplateSelector='{TemplateBinding ItemTemplateSelector}' TextElement.Foreground='{TemplateBinding Foreground}' Margin='10,7,30,7' VerticalAlignment='Center' IsHitTestVisible='False' ClipToBounds='True'/>
                  <Popup x:Name='PART_Popup' IsOpen='{TemplateBinding IsDropDownOpen}' Placement='Bottom' AllowsTransparency='True' Focusable='False' PopupAnimation='None'>
                    <Border Background='#101C30' BorderBrush='#6983A8' BorderThickness='1' CornerRadius='6' Padding='3' Width='{Binding ActualWidth, RelativeSource={RelativeSource TemplatedParent}}' MaxHeight='{TemplateBinding MaxDropDownHeight}'>
                      <ScrollViewer CanContentScroll='True' VerticalScrollBarVisibility='Auto' HorizontalScrollBarVisibility='Disabled'><ItemsPresenter KeyboardNavigation.DirectionalNavigation='Contained'/></ScrollViewer>
                    </Border>
                  </Popup>
                </Grid>
              </Border>
              <ControlTemplate.Triggers>
                <Trigger Property='IsMouseOver' Value='True'><Setter TargetName='Chrome' Property='BorderBrush' Value='#96B7EF'/></Trigger>
                <Trigger Property='IsKeyboardFocusWithin' Value='True'><Setter TargetName='Chrome' Property='BorderBrush' Value='#A7C5FF'/></Trigger>
                <Trigger Property='IsEnabled' Value='False'><Setter TargetName='Chrome' Property='Background' Value='#182238'/><Setter Property='Foreground' Value='#B7C5DA'/></Trigger>
              </ControlTemplate.Triggers>
            </ControlTemplate></Setter.Value></Setter>
          </Style>
          <Style TargetType='ComboBoxItem'>
            <Setter Property='Background' Value='#101C30'/><Setter Property='Foreground' Value='#F1F5FC'/><Setter Property='Padding' Value='9,8'/><Setter Property='HorizontalContentAlignment' Value='Stretch'/><Setter Property='FocusVisualStyle' Value='{x:Null}'/>
            <Setter Property='Template'><Setter.Value><ControlTemplate TargetType='ComboBoxItem'>
              <Border x:Name='ItemChrome' Background='{TemplateBinding Background}' Padding='{TemplateBinding Padding}' CornerRadius='4'><ContentPresenter x:Name='ItemText' TextElement.Foreground='{TemplateBinding Foreground}' HorizontalAlignment='{TemplateBinding HorizontalContentAlignment}'/></Border>
              <ControlTemplate.Triggers>
                <Trigger Property='IsHighlighted' Value='True'><Setter Property='Background' Value='#29446D'/><Setter Property='Foreground' Value='#FFFFFF'/></Trigger>
                <Trigger Property='IsSelected' Value='True'><Setter Property='Background' Value='#315AA0'/><Setter Property='Foreground' Value='#FFFFFF'/></Trigger>
                <Trigger Property='IsEnabled' Value='False'><Setter Property='Foreground' Value='#AFBED3'/></Trigger>
              </ControlTemplate.Triggers>
            </ControlTemplate></Setter.Value></Setter>
          </Style>
          <Style TargetType='TextBox'><Setter Property='Foreground' Value='#E8EEFB'/><Setter Property='Background' Value='#111C30'/><Setter Property='BorderBrush' Value='#293650'/><Setter Property='Padding' Value='8,6'/><Setter Property='FontSize' Value='12'/><Setter Property='CaretBrush' Value='White'/></Style>
        </ResourceDictionary>";

        public FloatingApp(string directory, bool selfTest, bool popupTest)
        {
            dataDirectory = directory;
            api = new Api(directory);
            Resources.MergedDictionaries.Add((ResourceDictionary)XamlReader.Parse(ThemeMarkup));
            InitializeDshTheme();
            ShutdownMode = ShutdownMode.OnExplicitShutdown;
            Dictionary<string, object> control = api.Read("floating-control.json");
            session = GlobalProfile;
            requestId = Value.Text(control, "requestId");
            preview = Value.Boolean(control, "preview");
            popupMode = Value.Text(control, "presentation") == "popup";
            testMode = selfTest || popupTest;
            try { string savedHotkey = Value.Text(api.Read("popup-options.json"), "hotkey"); if (ValidHotkey(savedHotkey)) hotkey = savedHotkey; } catch (FileNotFoundException) { }
            try { Dictionary<string, object> saved = api.Read("floating-position.json"); offsetRight = Value.Number(saved, "right", offsetRight); offsetBottom = Value.Number(saved, "bottom", offsetBottom); } catch (FileNotFoundException) { }
            badge = MakeWindow("Agent ImageGen 生图悬浮按钮", 246, 36);
            badge.ShowActivated = false;
            BuildBadge();
            panel = MakeWindow("Agent ImageGen 生图参数", 360, 560);
            BuildPanel();
            badge.SourceInitialized += delegate { badgeHandle = new WindowInteropHelper(badge).Handle; };
            panel.SourceInitialized += delegate { panelHandle = new WindowInteropHelper(panel).Handle; };
            panel.Deactivated += delegate {
                if (!shuttingDown && (toolView==null||!toolView.NativeDialogOpen)) ClosePanel();
            };
            panel.PreviewKeyDown += delegate(object sender, KeyEventArgs args) { if (args.Key == Key.Escape) { ClosePanel(); args.Handled = true; } };
            badge.PreviewKeyDown += delegate(object sender, KeyEventArgs args) { if (args.Key == Key.Return || args.Key == Key.Space) { TogglePanel(); args.Handled = true; } };
            badge.Closed += delegate { Shutdown(); };
            Exit += delegate {
                shuttingDown = true; tracking.Stop(); polling.Stop(); ReleaseHotkey();
                if (shortcutSource != null) shortcutSource.RemoveHook(ShortcutMessage);
                if (tray != null) { tray.Visible = false; tray.Dispose(); }
                api.Dispose();
                try { File.Delete(System.IO.Path.Combine(dataDirectory, "floating-runtime.json")); } catch { }
            };
            Startup += async delegate {
                if (popupTest) {
                    await VerifyPopup();
                    Shutdown();
                    return;
                }
                if (selfTest) {
                    await VerifyInterface();
                    Shutdown();
                    return;
                }
                target = Native.FindCodex();
                if (popupMode) StartPopup(); else { badge.Show(); panel.Owner = badge; }
                Track();
                WriteRuntime();
                await Refresh();
                if (Value.Boolean(control, "expand")) await OpenPanel();
            };
            tracking.Interval = TimeSpan.FromMilliseconds(220);
            tracking.Tick += delegate { Track(); CheckControl(); };
            if (!testMode) tracking.Start();
            polling.Interval = TimeSpan.FromMilliseconds(1600);
            polling.Tick += async delegate { if (!popupMode || panelOpen) await Refresh(); };
            if (!testMode) polling.Start();
        }

        static bool ValidHotkey(string value) { return value == "Ctrl+Alt+I" || value == "Ctrl+Shift+I" || value == "Alt+Shift+I"; }

        void StartPopup()
        {
            badgeHandle = new WindowInteropHelper(badge).EnsureHandle();
            shortcutSource = HwndSource.FromHwnd(badgeHandle);
            shortcutSource.AddHook(ShortcutMessage);
            panel.Owner = null;
            BuildTray();
        }

        void BuildTray()
        {
            if (tray != null) return;
            tray = new System.Windows.Forms.NotifyIcon();
            using (System.Drawing.Bitmap bitmap = new System.Drawing.Bitmap(32, 32)) {
                using (System.Drawing.Graphics drawing = System.Drawing.Graphics.FromImage(bitmap)) {
                    drawing.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
                    drawing.Clear(System.Drawing.Color.Transparent);
                    using (System.Drawing.Brush fill = new System.Drawing.SolidBrush(System.Drawing.Color.FromArgb(76, 125, 255))) drawing.FillEllipse(fill, 1, 1, 30, 30);
                    using (System.Drawing.Font font = new System.Drawing.Font("Segoe UI", 22, System.Drawing.FontStyle.Bold, System.Drawing.GraphicsUnit.Pixel)) {
                        System.Drawing.StringFormat alignment = new System.Drawing.StringFormat(); alignment.Alignment = System.Drawing.StringAlignment.Center; alignment.LineAlignment = System.Drawing.StringAlignment.Center;
                        drawing.DrawString("a", font, System.Drawing.Brushes.White, new System.Drawing.RectangleF(0, -2, 32, 32), alignment);
                    }
                }
                IntPtr iconHandle = bitmap.GetHicon();
                try { using (System.Drawing.Icon icon = System.Drawing.Icon.FromHandle(iconHandle)) tray.Icon = (System.Drawing.Icon)icon.Clone(); } finally { Native.DestroyIcon(iconHandle); }
            }
            tray.Text = "Agent ImageGen · " + hotkey;
            System.Windows.Forms.ContextMenuStrip menu = new System.Windows.Forms.ContextMenuStrip();
            menu.Items.Add("生图参数（" + hotkey + "）", null, delegate { Dispatcher.BeginInvoke(new System.Action(async delegate { await OpenPanel(); })); });
            System.Windows.Forms.ToolStripMenuItem shortcuts = new System.Windows.Forms.ToolStripMenuItem("快捷键");
            foreach (string option in new string[] { "Ctrl+Alt+I", "Ctrl+Shift+I", "Alt+Shift+I" }) {
                string selected = option;
                System.Windows.Forms.ToolStripMenuItem item = new System.Windows.Forms.ToolStripMenuItem(option);
                item.Checked = option == hotkey;
                item.Click += delegate { Dispatcher.BeginInvoke(new System.Action(delegate {
                    ReleaseHotkey(); hotkey = selected; hotkeyError = "";
                    api.Write("popup-options.json", new { hotkey = hotkey });
                    tray.Visible = false; tray.Dispose(); tray = null; BuildTray(); Track();
                })); };
                shortcuts.DropDownItems.Add(item);
            }
            menu.Items.Add(shortcuts);
            menu.Items.Add("仅在 Codex / ChatGPT 前台时响应快捷键").Enabled = false;
            menu.Items.Add(new System.Windows.Forms.ToolStripSeparator());
            menu.Items.Add("退出 Agent ImageGen", null, delegate { Dispatcher.BeginInvoke(new System.Action(delegate { Shutdown(); })); });
            tray.ContextMenuStrip = menu;
            tray.DoubleClick += delegate { Dispatcher.BeginInvoke(new System.Action(async delegate { await OpenPanel(); })); };
            tray.Visible = true;
        }

        bool RegisterShortcut()
        {
            if (hotkeyRegistered) return true;
            uint modifiers = hotkey == "Ctrl+Shift+I" ? 6u : hotkey == "Alt+Shift+I" ? 5u : 3u;
            hotkeyRegistered = Native.RegisterHotKey(badgeHandle, ShortcutId, modifiers | 0x4000u, 0x49u);
            if (!hotkeyRegistered) {
                string message = "快捷键 " + hotkey + " 被占用；请从托盘菜单更换快捷键。";
                if (message != hotkeyError && tray != null) {
                    tray.ShowBalloonTip(7000, "ArtClaw 快捷键", message, System.Windows.Forms.ToolTipIcon.Warning);
                }
                hotkeyError = message;
            } else hotkeyError = "";
            return hotkeyRegistered;
        }

        void ReleaseHotkey()
        {
            if (hotkeyRegistered) Native.UnregisterHotKey(badgeHandle, ShortcutId);
            hotkeyRegistered = false;
        }

        IntPtr ShortcutMessage(IntPtr handle, int message, IntPtr key, IntPtr detail, ref bool handled)
        {
            if (message == 0x0312 && key.ToInt32() == ShortcutId) {
                IntPtr foreground = Native.GetForegroundWindow();
                if (testMode || Native.IsCodex(foreground) || foreground == panelHandle) TogglePanel();
                handled = true;
            }
            return IntPtr.Zero;
        }

        Window MakeWindow(string title, double width, double height)
        {
            return new Window {
                Title = title, Width = width, Height = height, WindowStyle = WindowStyle.None,
                ResizeMode = ResizeMode.NoResize, AllowsTransparency = true, Background = Brushes.Transparent,
                ShowInTaskbar = preview, Topmost = true, FontFamily = new FontFamily("Segoe UI, Microsoft YaHei"),
                Foreground = Brush("#E8EEFB"), UseLayoutRounding = true, SnapsToDevicePixels = true,
                WindowStartupLocation = WindowStartupLocation.Manual
            };
        }

        static SolidColorBrush Brush(string color) { return (SolidColorBrush)new BrushConverter().ConvertFromString(color); }
        TextBlock Text(string value, double size, string color) { return new TextBlock { Text = value, FontSize = size, Foreground = Brush(color), VerticalAlignment = VerticalAlignment.Center }; }
        Button Action(string caption, string accessible, RoutedEventHandler callback)
        {
            Button button = new Button { Content = caption };
            AutomationProperties.SetName(button, accessible);
            button.Click += callback;
            return button;
        }

        void BuildBadge()
        {
            badgeSurface = new Border { CornerRadius = new CornerRadius(17), Background = Brush("#0E182B"), BorderBrush = Brush("#344B76"), BorderThickness = new Thickness(1), Padding = new Thickness(12, 0, 11, 0), Cursor = Cursors.Hand };
            Grid row = new Grid();
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(13) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            statusDot = new Ellipse { Width = 6, Height = 6, Fill = Brush("#64738E"), HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Center };
            row.Children.Add(statusDot);
            TextBlock label = Text("Agent ImageGen", 12, "#D7E3F9"); Grid.SetColumn(label, 1); row.Children.Add(label);
            badgeSummary = Text("连接中", 11, "#8FA3C5"); badgeSummary.Margin = new Thickness(9, 0, 3, 0); badgeSummary.TextTrimming = TextTrimming.CharacterEllipsis; Grid.SetColumn(badgeSummary, 2); row.Children.Add(badgeSummary);
            badgeProgress = Text("⌃", 11, "#6485BD"); Grid.SetColumn(badgeProgress, 3); row.Children.Add(badgeProgress);
            badgeSurface.Child = row; badge.Content = badgeSurface;
            AutomationProperties.SetName(badgeSurface, "Agent ImageGen，点击设置，拖动调整位置");
            badgeSurface.ToolTip = "点击展开参数 · 拖动调整位置 · 右键退出";
            badgeSurface.MouseLeftButtonDown += delegate(object sender, MouseButtonEventArgs args) {
                pressed = true; dragging = false; dragStart = badge.PointToScreen(args.GetPosition(badge)); startLeft = badge.Left; startTop = badge.Top; badgeSurface.CaptureMouse(); args.Handled = true;
            };
            badgeSurface.MouseMove += delegate(object sender, MouseEventArgs args) {
                if (!pressed || args.LeftButton != MouseButtonState.Pressed) return;
                Point point = badge.PointToScreen(args.GetPosition(badge));
                double scale = Scale(badgeHandle);
                if (!dragging && (point - dragStart).Length > 5) { dragging = true; ClosePanel(); }
                if (dragging) { badge.Left = startLeft + (point.X - dragStart.X) / scale; badge.Top = startTop + (point.Y - dragStart.Y) / scale; }
            };
            badgeSurface.MouseLeftButtonUp += delegate(object sender, MouseButtonEventArgs args) {
                if (!pressed) return;
                pressed = false; badgeSurface.ReleaseMouseCapture();
                if (dragging) SavePosition(); else TogglePanel();
                dragging = false; args.Handled = true;
            };
            ContextMenu menu = new ContextMenu();
            MenuItem settings = new MenuItem { Header = "生图参数" }; settings.Click += delegate { TogglePanel(); }; menu.Items.Add(settings);
            MenuItem reset = new MenuItem { Header = "恢复悬浮位置" }; reset.Click += delegate { offsetRight = 36; offsetBottom = 112; Track(); PersistPosition(); }; menu.Items.Add(reset);
            menu.Items.Add(new Separator());
            MenuItem exit = new MenuItem { Header = "退出悬浮按钮" }; exit.Click += delegate { Shutdown(); }; menu.Items.Add(exit);
            badgeSurface.ContextMenu = menu;
        }

        void BuildPanel() { BuildDshPanel(); }

        void AddLabel(StackPanel stack, string caption) { TextBlock label = Text(caption, 10, "#8BA0C1"); label.Margin = new Thickness(0, 3, 0, 6); stack.Children.Add(label); }

        System.Windows.Controls.Primitives.UniformGrid Choices(string field, string[] values, string[] labels, int columns, bool shapes)
        {
            System.Windows.Controls.Primitives.UniformGrid grid = new System.Windows.Controls.Primitives.UniformGrid { Columns = columns, Margin = new Thickness(-2, 0, -2, 8) };
            List<Button> buttons = new List<Button>(); groups[field] = buttons;
            for (int index = 0; index < values.Length; index++) {
                string option = values[index];
                Button button = Action(labels[index] == "auto" ? "自动" : labels[index], field + " " + option, async delegate { await Patch(field, field == "count" ? (object)Int32.Parse(option) : option); });
                button.Tag = option; button.Margin = new Thickness(2); button.MinHeight = 31; button.Padding = new Thickness(4, 5, 4, 5);
                if (shapes) {
                    StackPanel tile = new StackPanel { HorizontalAlignment = HorizontalAlignment.Center };
                    if (option == "auto") tile.Children.Add(new TextBlock { Text = "A", FontSize = 14, Height = 21, HorizontalAlignment = HorizontalAlignment.Center });
                    else {
                        string[] sides = option.Split(':'); double ratio = Double.Parse(sides[0]) / Double.Parse(sides[1]);
                        Grid shape = new Grid { Width = 31, Height = 21 };
                        var outline=new Rectangle { Width = Math.Min(29, 18 * ratio), Height = Math.Min(18, 29 / ratio), StrokeThickness = 1, RadiusX = 1, RadiusY = 1, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };outline.SetResourceReference(Shape.StrokeProperty,"DshDim");shape.Children.Add(outline);
                        tile.Children.Add(shape);
                    }
                    TextBlock caption = Text(option == "auto" ? "自动" : option, 9, "#9CAFCE"); caption.HorizontalAlignment = HorizontalAlignment.Center; caption.Margin = new Thickness(0, 3, 0, 0); tile.Children.Add(caption); button.Content = tile;
                    caption.SetResourceReference(TextBlock.ForegroundProperty,"DshDim");
                }
                if (field == "mode") button.ToolTip = option == "speed" ? "低价慢速优先，失败后只在已批准预算内转官方" : "仅使用官方快速通道";
                buttons.Add(button); grid.Children.Add(button);
            }
            return grid;
        }

        async Task SaveBudget()
        {
            double amount;
            if (Double.TryParse(budget.Text, out amount) && amount >= 1 && amount <= 9007199254740991) {
                if (amount != Value.Number(state, "maxEstimatedCost", 200)) await Patch("maxEstimatedCost", Math.Round(amount));
            } else { error.Text = "预算请输入大于零的积分数"; error.Visibility = Visibility.Visible; }
        }


        async Task Patch(string field, object value)
        {
            if (rendering || String.IsNullOrEmpty(session)) return;
            string owner = session;
            int change = ++revision;
            pending++;
            state[field] = value;
            Render();
            await mutations.WaitAsync();
            try {
                Dictionary<string, object> patch = new Dictionary<string, object>(); patch[field] = value;
                Dictionary<string, object> result = await api.Call("set", new { session = owner, patch = patch }, false);
                if (owner == session && change == revision) { state = Value.Map(result, "state"); Render(); }
                error.Visibility = Visibility.Collapsed;
            } catch (Exception cause) { ShowError(cause); } finally { pending--; mutations.Release(); }
            if (pending == 0) await Refresh();
        }

        async Task Refresh()
        {
            if (refreshing || shuttingDown || String.IsNullOrEmpty(session)) return;
            refreshing = true;
            string owner = session;
            int current = revision;
            try {
                Dictionary<string, object> values = await api.Call("state", new { session = owner }, false);
                if (owner != session || current != revision || pending > 0) return;
                snapshot = values; state = Value.Map(values, "state");
                models.Clear(); foreach (object model in Value.List(values, "models")) { Dictionary<string, object> item = Value.Map(model); if (!item.ContainsKey("available") || Value.Boolean(item, "available")) models.Add(item); }
                await RefreshProvider();
                Render(); error.Visibility = Visibility.Collapsed;
            } catch (Exception cause) { ShowError(cause); } finally { refreshing = false; }
        }

        Dictionary<string, object> ActiveModel() { return models.Find(model => Value.Text(model, "id") == Value.Text(state, "model")) ?? new Dictionary<string, object>(); }
        double Estimate() {
            if (Value.Text(state,"platform") == "mori") return MoriEstimate();
            object price = Value.Get(Value.Map(Value.Map(ActiveModel(), "prices"), Value.Text(state, "mode")), Value.Text(state, "resolution"));
            return price == null ? -1 : Convert.ToDouble(price) * Value.Number(state, "count", 1);
        }

        void Render()
        {
            rendering = true;
            try {
                string policy = Value.Text(state, "policy");
                string policyLabel = policy == "manual" ? "手动" : policy == "auto" ? "自动" : "关闭";
                Dictionary<string, object> model = ActiveModel();
                string label = Value.Text(model, "label");
                List<string> summary = new List<string>(); summary.Add(policyLabel);
                if (policy != "off") {
                    summary.Add(label);
                    if (Value.Text(state, "ratio") != "auto") summary.Add(Value.Text(state, "ratio"));
                    if (Value.Text(state, "resolution") != "auto") summary.Add(Value.Text(state, "resolution").ToUpperInvariant());
                    if (Value.Number(state, "count", 1) > 1) summary.Add("×" + Value.Text(state, "count"));
                }
                badgeSummary.Text = String.Join(" · ", summary);
                if (Value.Text(state,"platform") == "mori") badgeSummary.Text = "mori · " + badgeSummary.Text;
                badgeSurface.ToolTip = badgeSummary.Text + "\n点击展开 · 拖动移动 · 右键退出";
                badgeProgress.Text = panelOpen ? "⌄" : "⌃";
                statusDot.Fill = Brush(policy == "off" ? "#64738E" : "#33CC7F");
                description.Text = policy == "auto" ? "由 Codex 判断何时出图与参数，预算是硬上限。" : policy == "manual" ? "按下面的参数生图；继续在聊天里描述画面。" : "关闭自动生图介入；参数保留，随时可开启。";
                if (!modelPicker.IsDropDownOpen) {
                    modelPicker.Items.Clear();
                    foreach (Dictionary<string, object> item in models) { ComboBoxItem entry = new ComboBoxItem { Content = Value.Text(item, "label"), Tag = Value.Text(item, "id"), ToolTip = Value.Text(item, "hint") }; modelPicker.Items.Add(entry); if (Value.Text(item, "id") == Value.Text(state, "model")) modelPicker.SelectedItem = entry; }
                }
                modelPicker.IsEnabled = policy != "auto";
                Dictionary<string, object> channel = Value.Map(Value.Map(model, "optionsByMode"), Value.Text(state, "mode"));
                if (channel.Count == 0) channel = model;
                foreach (KeyValuePair<string, List<Button>> group in groups) {
                    foreach (Button button in group.Value) {
                        string option = Convert.ToString(button.Tag);
                        bool supported = true;
                        if (group.Key == "ratio") supported = Value.Contains(Value.List(channel, "ratios"), option);
                        if (group.Key == "resolution") supported = Value.Contains(Value.List(channel, "resolutions"), option);
                        if (group.Key == "mode") supported = Value.Contains(Value.List(model, "modes"), option);
                        if (group.Key == "count") supported = Int32.Parse(option) <= Value.Number(model, "countMax", 4);
                        button.IsEnabled = supported && (group.Key == "policy" || group.Key == "platform" || policy != "auto");
                        bool selected = Value.Text(state, group.Key) == option;
                        button.Background = Brush(selected ? "#21375F" : "#121D33");
                        button.BorderBrush = Brush(selected ? "#5D88FF" : "#293650");
                    }
                }
                if (!budget.IsKeyboardFocusWithin) budget.Text = Value.Text(state, "maxEstimatedCost");
                RenderProvider();
                double estimate = Estimate();
                cost.Text = estimate < 0 ? "预计消耗 —" : "预计消耗 " + estimate.ToString("0.###") + " 积分  ·  " + Value.Text(state, "count") + " 张";
                bool over = estimate > Value.Number(state, "maxEstimatedCost", 200);
                cost.Foreground = Brush(over ? "#FF969E" : "#93B2F7"); adoptBudget.Visibility = over ? Visibility.Visible : Visibility.Collapsed;
                Dictionary<string, object> spend = Value.Map(snapshot, "spend");
                balance.Text = Value.Get(spend, "remaining") == null ? "本地累计消耗 " + Value.Number(spend, "spent", 0) + " 积分" : "估算余额 " + Value.Text(spend, "remaining") + " · 累计 " + Value.Text(spend, "spent");
                RenderDsh();
            } finally { rendering = false; }
        }


        void ShowError(Exception cause) { error.Text = cause.Message; error.Visibility = Visibility.Visible; }

        static double Luminance(Color color)
        {
            double[] channels = new double[] { color.R / 255.0, color.G / 255.0, color.B / 255.0 };
            for (int index = 0; index < 3; index++) channels[index] = channels[index] <= .04045 ? channels[index] / 12.92 : Math.Pow((channels[index] + .055) / 1.055, 2.4);
            return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
        }

        static double Contrast(System.Windows.Media.Brush foreground, System.Windows.Media.Brush background)
        {
            double left = Luminance(((SolidColorBrush)foreground).Color), right = Luminance(((SolidColorBrush)background).Color);
            return (Math.Max(left, right) + .05) / (Math.Min(left, right) + .05);
        }

        double VerifyColors()
        {
            StackPanel sample = new StackPanel { Margin = new Thickness(18) };
            sample.Children.Add(Text("ArtClaw · 下拉框颜色检查", 18, "#F1F5FC"));
            TextBlock hint = Text("收起状态 / 禁用状态 / 普通选项 / 选中选项", 12, "#B7C5DA"); hint.Margin = new Thickness(0, 8, 0, 14); sample.Children.Add(hint);
            Style comboStyle = (Style)FindResource(typeof(ComboBox));
            Style itemStyle = (Style)FindResource(typeof(ComboBoxItem));
            ComboBox closed = new ComboBox { Style = comboStyle, Margin = new Thickness(0, 0, 0, 10) };
            closed.Items.Add(new ComboBoxItem { Content = "ArtClaw · 当前聊天", Style = itemStyle }); closed.SelectedIndex = 0; sample.Children.Add(closed);
            ComboBox disabled = new ComboBox { Style = comboStyle, IsEnabled = false, Margin = new Thickness(0, 0, 0, 10) };
            disabled.Items.Add(new ComboBoxItem { Content = "GPT2.6 设计 · 自动模式下保留偏好", Style = itemStyle }); disabled.SelectedIndex = 0; sample.Children.Add(disabled);
            ComboBoxItem ordinary = new ComboBoxItem { Style = itemStyle, Content = "ArtClaw · 当前聊天 · 9133a001" }; sample.Children.Add(ordinary);
            ComboBoxItem selected = new ComboBoxItem { Style = itemStyle, Content = "ArtClaw · 当前聊天 · 9133a002", IsSelected = true }; sample.Children.Add(selected);
            TextBlock scrollingLabel = Text("细窄滚动条 · 支持滚轮与拖动", 12, "#B7C5DA"); scrollingLabel.Margin = new Thickness(0, 14, 0, 8); sample.Children.Add(scrollingLabel);
            StackPanel rows = new StackPanel();
            for (int index = 1; index <= 16; index++) { TextBlock row = Text("参数项目 " + index, 12, "#F1F5FC"); row.Margin = new Thickness(10, 6, 0, 6); rows.Children.Add(row); }
            ScrollViewer scrolling = new ScrollViewer { Style = (Style)FindResource(typeof(ScrollViewer)), Content = rows, Height = 110, VerticalScrollBarVisibility = ScrollBarVisibility.Auto, HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled };
            sample.Children.Add(scrolling);
            Border frame = new Border { Width = 520, Height = 400, Background = Brush("#0C1527"), Child = sample };
            frame.Measure(new Size(520, 400)); frame.Arrange(new System.Windows.Rect(0, 0, 520, 400)); frame.UpdateLayout();
            ScrollBar slimBar = (ScrollBar)scrolling.Template.FindName("PART_VerticalScrollBar", scrolling);
            if (slimBar == null || slimBar.ActualWidth > 8 || scrolling.ScrollableHeight <= 0) throw new Exception("细窄滚动条没有正确布局：width=" + (slimBar == null ? -1 : slimBar.ActualWidth) + ", extent=" + scrolling.ExtentHeight + ", viewport=" + scrolling.ViewportHeight + ", content=" + rows.ActualHeight);
            slimBar.ApplyTemplate();
            Track scrollTrack = (Track)slimBar.Template.FindName("PART_Track", slimBar);
            if (scrollTrack == null) throw new Exception("滚动条缺少可拖动轨道");
            scrolling.ScrollToVerticalOffset(80); frame.UpdateLayout();
            if (scrolling.VerticalOffset <= 0 || scrollTrack.Thumb.ActualHeight < 20) throw new Exception("滚动条未能滚动或滑块过小");
            double minimum = Double.MaxValue;
            foreach (ComboBox combo in new ComboBox[] { closed, disabled }) {
                Border chrome = (Border)combo.Template.FindName("Chrome", combo);
                ContentPresenter text = (ContentPresenter)combo.Template.FindName("SelectionText", combo);
                if (chrome == null || text == null) throw new Exception("下拉框没有使用完整深色模板");
                minimum = Math.Min(minimum, Contrast(System.Windows.Documents.TextElement.GetForeground(text), chrome.Background));
            }
            foreach (ComboBoxItem item in new ComboBoxItem[] { ordinary, selected }) {
                Border chrome = (Border)item.Template.FindName("ItemChrome", item);
                ContentPresenter text = (ContentPresenter)item.Template.FindName("ItemText", item);
                minimum = Math.Min(minimum, Contrast(System.Windows.Documents.TextElement.GetForeground(text), chrome.Background));
            }
            if (minimum < 4.5) throw new Exception("下拉框文字对比度不足：" + minimum);
            RenderTargetBitmap bitmap = new RenderTargetBitmap(520, 400, 96, 96, PixelFormats.Pbgra32); bitmap.Render(frame);
            PngBitmapEncoder encoder = new PngBitmapEncoder(); encoder.Frames.Add(BitmapFrame.Create(bitmap));
            using (FileStream output = File.Create(System.IO.Path.Combine(dataDirectory, "native-colors.png"))) encoder.Save(output);
            return minimum;
        }

        async Task VerifyPopup()
        {
            try {
                popupMode = true;
                target = Native.FindCodex();
                StartPopup();
                foreach (string candidate in new string[] { hotkey, "Ctrl+Shift+I", "Alt+Shift+I" }) { hotkey = candidate; if (RegisterShortcut()) break; }
                if (!hotkeyRegistered) throw new Exception(hotkeyError);
                if (badge.IsVisible || panel.IsVisible) throw new Exception("快捷键助手启动后未保持隐藏");
                await OpenPanel();
                if (!panel.IsVisible || badge.IsVisible) throw new Exception("参数弹窗未独立显示");
                VerifyPickerDoesNotCollapsePanel();
                await SaveBudget();
                ClosePanel();
                if (panel.IsVisible || badge.IsVisible) throw new Exception("收起后仍有窗口显示");
                bool handled = false;
                ShortcutMessage(badgeHandle, 0x0312, new IntPtr(ShortcutId), IntPtr.Zero, ref handled);
                if (!handled || !panel.IsVisible) throw new Exception("快捷键事件未重新打开弹窗");
                ClosePanel();
                ReleaseHotkey();
                if (hotkeyRegistered) throw new Exception("退出时未释放快捷键");
                api.Write("popup-ui-test.json", new { success = true, startsHidden = true, opensWithoutBadge = true, hotkeyRegistered = true, hotkeyMessageOpens = true, hidesAfterClose = true, unregisters = true, session = session });
            } catch (Exception cause) {
                api.Write("popup-ui-test.json", new { success = false, error = cause.ToString() });
                Environment.ExitCode = 1;
            }
        }

        void VerifyPickerDoesNotCollapsePanel()
        {
            ShowToolSheet();
            popupMode=false;
            try {
                toolView.RunNativeDialog(delegate {
                    Track(IntPtr.Zero);
                    if(!panelOpen||!panel.IsVisible||toolSheet==null)
                        throw new Exception("系统选图窗口抢占前台时收起了参数面板");
                    return false;
                });
            } finally {
                popupMode=true;
                CloseToolSheet();
            }
        }

        async Task VerifyInterface()
        {
            Dictionary<string, object> original = new Dictionary<string, object>();
            try {
                await Refresh();
                if (models.Count == 0) throw new Exception("模型目录未加载");
                StackPanel content = panelStack;
                foreach (UIElement child in content.Children) {
                    TextBlock label = child as TextBlock;
                    if (label != null && (label.Text.Contains("参数方案") || label.Text.Contains("最近生成") || label.Text.Contains("参数绑定"))) throw new Exception("面板仍包含方案或历史区域");
                }
                if (!groups.ContainsKey("platform") || Convert.ToString(((FrameworkElement)modelPicker.Parent).Tag)!="模型") throw new Exception("面板缺少平台入口或模型位置错误");
                string legacy = new JavaScriptSerializer().Serialize(Value.Map(api.Read("state.json"), "sessions"));
                foreach (string key in new string[] { "platform","quality","canvasId","canvasName","saveDir","libraryStyleIds","policy", "model", "ratio", "resolution", "count", "mode", "maxEstimatedCost" }) original[key] = Value.Get(state, key);
                await Patch("policy", "manual");
                if (!modelPicker.IsEnabled) throw new Exception("手动模式模型选择未启用");
                await Patch("ratio", "9:16");
                await Patch("resolution", "2k");
                await Patch("count", 2);
                if (Estimate() < 0 || !badgeSummary.Text.Contains("9:16") || !badgeSummary.Text.Contains("2K") || !badgeSummary.Text.Contains("×2")) throw new Exception("胶囊参数与积分联动无效");
                Dictionary<string, object> stored = Value.Map(await api.Call("state", new { session = GlobalProfile }, false), "state");
                if (Value.Text(stored, "ratio") != "9:16" || Value.Text(stored, "count") != "2") throw new Exception("全局参数未保存到后端");
                foreach (string fresh in new string[] { "native-new-chat-a", "native-new-chat-b" }) {
                    Dictionary<string, object> result = await api.Call("context", new { session = fresh, settingsProfile = "legacy-profile" }, true);
                    if (Value.Text(result, "settingsProfile") != GlobalProfile || Value.Text(Value.Map(result, "state"), "ratio") != "9:16") throw new Exception("聊天未读取唯一的全局参数");
                }
                if (new JavaScriptSerializer().Serialize(Value.Map(api.Read("state.json"), "sessions")) != legacy) throw new Exception("旧参数数据被修改");
                await Patch("policy", "auto");
                if (modelPicker.IsEnabled || groups["ratio"][1].IsEnabled) throw new Exception("自动模式没有锁定参数");
                double minimumContrast = VerifyColors();
                await Patch("policy", "manual");
                FrameworkElement frame = (FrameworkElement)panel.Content;
                frame.Measure(new Size(360, 560)); frame.Arrange(new Rect(0, 0, 360, 560)); frame.UpdateLayout();
                RenderTargetBitmap bitmap = new RenderTargetBitmap(360, 560, 96, 96, PixelFormats.Pbgra32); bitmap.Render(frame);
                PngBitmapEncoder encoder = new PngBitmapEncoder(); encoder.Frames.Add(BitmapFrame.Create(bitmap));
                string preview = System.IO.Path.Combine(dataDirectory, "native-panel.png");
                using (FileStream output = File.Create(preview)) encoder.Save(output);
                await Patch("platform","mori");
                await Patch("model","gpt-image-2.6-flare");
                await Patch("quality","max");
                if(channelSection.Visibility!=Visibility.Collapsed || qualitySlider.Maximum!=4 || MoriEstimate()!=-1) throw new Exception("Mori 原生控件或未验证报价状态错误");
                await Patch("model","gpt-image-2");
                if(qualitySlider.Maximum!=2 || Value.Text(state,"quality")!="high") throw new Exception("Mori 三档质量限制无效");
                await Patch("model","midjourney/midjourney-v8.2");
                if(Value.Text(state,"resolution")!="1k" || qualitySection.Visibility!=Visibility.Collapsed) throw new Exception("Midjourney 参数限制无效");
                await Patch("model","gpt-image-2.6-flare");
                await Patch("model","gemini-3.1-flash-image");
                VerifyDshLayout();
                frame.Measure(new Size(360,560)); frame.Arrange(new Rect(0,0,360,560)); frame.UpdateLayout();
                RenderTargetBitmap moriBitmap=new RenderTargetBitmap(360,560,96,96,PixelFormats.Pbgra32);moriBitmap.Render(frame);
                PngBitmapEncoder moriEncoder=new PngBitmapEncoder();moriEncoder.Frames.Add(BitmapFrame.Create(moriBitmap));
                using(FileStream output=File.Create(System.IO.Path.Combine(dataDirectory,"native-mori-panel.png")))moriEncoder.Save(output);
                await Patch("platform","artclaw");
                if(Value.Text(state,"ratio")!="9:16" || Value.Text(state,"resolution")!="2k") throw new Exception("平台切换丢失 ArtClaw 参数");
                ShowHookTrustNotice(new Dictionary<string, object> { { "version", "0.7.3" } });
                if (hookTrustNotice.Visibility != Visibility.Collapsed) throw new Exception("首次安装不应显示更新提醒");
                var upgrade = new Dictionary<string, object> { { "version", "0.7.3" }, { "previousVersion", "0.7.2" } };
                ShowHookTrustNotice(upgrade);
                if (hookTrustNotice.Visibility != Visibility.Visible || !hookTrustMessage.Text.Contains("重新信任 SessionStart 和 UserPromptSubmit"))
                    throw new Exception("更新后应明确提醒重新信任两项钩子");
                dismissHookTrust.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                ShowHookTrustNotice(upgrade);
                if (hookTrustNotice.Visibility != Visibility.Collapsed) throw new Exception("已确认的版本不应重复显示提醒");
                upgrade["version"] = "0.7.4";
                ShowHookTrustNotice(upgrade);
                if (hookTrustNotice.Visibility != Visibility.Visible) throw new Exception("下次升级应再次提醒");
                var fixtureTool=new Dictionary<string,object>{{"id","fixture-tool"},{"title","表单回归示例"},{"defaults",new Dictionary<string,object>{{"kind","add"},{"designConfig",new Dictionary<string,object>{{"keep",true}}}}},{"inputs",new object[]{new Dictionary<string,object>{{"id","kind"},{"type","select"},{"options",new object[]{"add","remove"}}},new Dictionary<string,object>{{"id","target"},{"type","text"},{"visibleWhen",new Dictionary<string,object>{{"fieldId","kind"},{"operator","equals"},{"value","remove"}}}},new Dictionary<string,object>{{"id","designConfig"},{"type","json"}},new Dictionary<string,object>{{"id","future"},{"type","future-kind"}}}}};
                fixtureTool["description"]="第一段很长的智能工具说明，用来模拟社区工作流的提示词和素材要求。\r\n\r\n第二段保留在详情页。\n\n第三段补充输出要求。";
                var fixtureInputs=new List<object>(Value.List(fixtureTool,"inputs"));
                fixtureInputs.Add(new Dictionary<string,object>{{"id","tags"},{"type","multiselect"},{"options",new object[]{"A","B","C"}},{"defaultValue",new object[]{"A","C"}}});
                fixtureInputs.Add(new Dictionary<string,object>{{"id","strength"},{"type","range"},{"min",0},{"max",100},{"step",5},{"defaultValue",50}});fixtureTool["inputs"]=fixtureInputs.ToArray();
                Func<object,Task<Dictionary<string,object>>> fixtureCall=async delegate(object payload){
                    var args=Value.Map(new JavaScriptSerializer().DeserializeObject(new JavaScriptSerializer().Serialize(payload)));
                    if(Value.Text(args,"action")=="status")return new Dictionary<string,object>{{"direct",true}};
                    if(Value.Text(args,"action")=="tools")return new Dictionary<string,object>{{"tools",new object[]{fixtureTool}}};
                    if(Value.Text(args,"action")=="tool")return new Dictionary<string,object>{{"tool",fixtureTool}};
                    return await api.Call("mori",payload,true);
                };
                await new MoriToolWindow(fixtureCall,state).VerifyFixture(dataDirectory);
                api.Write("floating-ui-test.json", new { success = true, models = models.Count, session = session, manualControls = true, automaticLock = true, persisted = true, estimatedCost = Estimate(), globalOnly = true, noProfileSelector = true, historyRemoved = true, preservedLegacyData = true, slimScrolls = true, minimumContrast = minimumContrast, colorPreview = System.IO.Path.Combine(dataDirectory, "native-colors.png"), panelPreview = preview });
            } catch (Exception cause) {
                api.Write("floating-ui-test.json", new { success = false, error = cause.ToString() });
                Environment.ExitCode = 1;
            }
            if (original.Count > 0) await api.Call("set", new { session = GlobalProfile, patch = original }, false);
        }

        static double Scale(IntPtr handle) { try { uint dpi = Native.GetDpiForWindow(handle); return dpi > 0 ? dpi / 96.0 : 1; } catch (EntryPointNotFoundException) { return 1; } }
        void PersistPosition() { try { api.Write("floating-position.json", new { right = offsetRight, bottom = offsetBottom }); } catch (Exception cause) { ShowError(cause); } }
        void SavePosition() {
            Native.Rect rect;
            if (target != IntPtr.Zero && Native.GetWindowRect(target, out rect)) {
                Native.Rect own; Native.GetWindowRect(badgeHandle, out own); double scale = Scale(badgeHandle);
                offsetRight = (rect.Right - own.Right) / scale; offsetBottom = (rect.Bottom - own.Bottom) / scale; PersistPosition();
            }
        }

        void WriteRuntime() { api.Write("floating-runtime.json", new { pid = Process.GetCurrentProcess().Id, version = "0.7.5", session = session, ready = true, requestId = requestId, presentation = popupMode ? "popup" : "floating", hotkey = popupMode ? hotkey : null, hotkeyRegistered = hotkeyRegistered, hotkeyError = hotkeyError, badgeVisible = badge.IsVisible, panelVisible = panel.IsVisible }); }

        async void CheckControl()
        {
            try {
                Dictionary<string, object> control = api.Read("floating-control.json");
                string incoming = Value.Text(control, "requestId");
                if (incoming == requestId || pending > 0) return;
                requestId = incoming;
                preview = Value.Boolean(control, "preview");
                badge.ShowInTaskbar = preview; panel.ShowInTaskbar = preview;
                if (Value.Text(control, "action") == "stop") { Shutdown(); return; }
                bool nextPopup = Value.Text(control, "presentation") == "popup";
                if (nextPopup != popupMode) {
                    ClosePanel(); ReleaseHotkey();
                    if (shortcutSource != null) { shortcutSource.RemoveHook(ShortcutMessage); shortcutSource = null; }
                    if (tray != null) { tray.Visible = false; tray.Dispose(); tray = null; }
                    popupMode = nextPopup;
                    if (popupMode) { badge.Hide(); StartPopup(); } else { badge.Show(); panel.Owner = badge; }
                }
                session = GlobalProfile;
                await Refresh();
                Track();
                if (Value.Boolean(control, "expand")) await OpenPanel();
                WriteRuntime();
            } catch (IOException) { }
        }

        void Track() { Track(Native.GetForegroundWindow()); }

        void Track(IntPtr foreground)
        {
            if(toolView!=null&&toolView.NativeDialogOpen)return;
            if (Native.IsCodex(foreground)) target = foreground;
            if (target == IntPtr.Zero || !Native.IsWindow(target)) target = Native.FindCodex();
            bool own = foreground == badgeHandle || foreground == panelHandle;
            bool visible = preview || own || (target != IntPtr.Zero && foreground == target && !Native.IsIconic(target));
            if (popupMode) {
                bool wasRegistered = hotkeyRegistered;
                if (visible) RegisterShortcut(); else ReleaseHotkey();
                if (badge.IsVisible) badge.Hide();
                if (panelOpen) PositionPopup();
                if (wasRegistered != hotkeyRegistered) WriteRuntime();
                return;
            }
            if (!visible) { ClosePanel(); if (badge.IsVisible) { badge.Hide(); WriteRuntime(); } return; }
            if (!badge.IsVisible) { badge.Show(); WriteRuntime(); }
            if (dragging || target == IntPtr.Zero) return;
            Native.Rect rect;
            if (!Native.GetWindowRect(target, out rect)) return;
            double scale = Scale(badgeHandle);
            Native.MonitorInfo info = new Native.MonitorInfo(); info.Size = Marshal.SizeOf(info); Native.GetMonitorInfo(Native.MonitorFromWindow(target, 2), ref info);
            int left = Math.Max(info.Work.Left + 8, Math.Min(rect.Right - (int)((offsetRight + badge.Width) * scale), info.Work.Right - (int)(badge.Width * scale) - 8));
            int top = Math.Max(info.Work.Top + 8, Math.Min(rect.Bottom - (int)((offsetBottom + badge.Height) * scale), info.Work.Bottom - (int)(badge.Height * scale) - 8));
            Native.SetWindowPos(badgeHandle, new IntPtr(-1), left, top, 0, 0, 0x0011);
            if (panelOpen) PositionPanel(info.Work, left, top, scale);
        }

        void PositionPanel(Native.Rect work, int left, int top, double scale)
        {
            panel.Height = Math.Min(560, (work.Bottom - work.Top - 24) / scale);
            int width = (int)(panel.Width * scale), height = (int)(panel.Height * scale);
            int panelLeft = Math.Max(work.Left + 8, Math.Min(left + (int)(badge.Width * scale) - width, work.Right - width - 8));
            int panelTop = top - height - 8;
            if (panelTop < work.Top + 8) panelTop = Math.Min(top + (int)(badge.Height * scale) + 8, work.Bottom - height - 8);
            panelTop = Math.Max(work.Top + 8, panelTop);
            Native.SetWindowPos(panelHandle, new IntPtr(-1), panelLeft, panelTop, 0, 0, 0x0011);
        }

        void PositionPopup()
        {
            IntPtr reference = target == IntPtr.Zero ? panelHandle : target;
            Native.MonitorInfo info = new Native.MonitorInfo(); info.Size = Marshal.SizeOf(info);
            if (!Native.GetMonitorInfo(Native.MonitorFromWindow(reference, 2), ref info)) return;
            double scale = Scale(panelHandle);
            panel.Height = Math.Min(560, (info.Work.Bottom - info.Work.Top - 32) / scale);
            Native.Rect rect;
            if (target == IntPtr.Zero || !Native.GetWindowRect(target, out rect)) rect = info.Work;
            int width = (int)(panel.Width * scale), height = (int)(panel.Height * scale);
            int left = Math.Max(info.Work.Left + 16, Math.Min(rect.Right - width - 32, info.Work.Right - width - 16));
            int top = Math.Max(info.Work.Top + 16, Math.Min(rect.Top + (rect.Bottom - rect.Top - height) / 2, info.Work.Bottom - height - 16));
            Native.SetWindowPos(panelHandle, new IntPtr(-1), left, top, 0, 0, 0x0011);
        }

        async Task OpenPanel()
        {
            panelOpen = true; panel.Show();
            if (popupMode) PositionPopup(); else Track();
            panel.Activate();
            if (!testMode) LoadHookTrustNotice();
            bool checkUpdates = !testMode && !ShowLastUpdate() && hookTrustNotice.Visibility != Visibility.Visible && String.IsNullOrEmpty(updateStatus.Text);
            await Refresh();
            WriteRuntime();
            if (checkUpdates) await RunUpdate("check");
        }

        async void TogglePanel()
        {
            if (panelOpen) { ClosePanel(); return; }
            await OpenPanel();
        }
        void ClosePanel() {
            bool changed=panelOpen;
            panelOpen=false;
            panel.Hide();
            badgeProgress.Text="⌃";
            if(changed&&!shuttingDown&&!testMode)WriteRuntime();
        }

        [STAThread]
        public static int Main(string[] args)
        {
            string directory = null;
            bool smoke = false;
            bool interfaceTest = false;
            bool popupTest = false;
            for (int index = 0; index < args.Length; index++) {
                if (args[index] == "--data" && index + 1 < args.Length) directory = System.IO.Path.GetFullPath(args[++index]);
                if (args[index] == "--self-test") smoke = true;
                if (args[index] == "--ui-test") interfaceTest = true;
                if (args[index] == "--popup-test") popupTest = true;
            }
            if (directory == null) return 2;
            try {
                if (smoke) {
                    using (Api api = new Api(directory)) {
                        Dictionary<string, object> control = api.Read("floating-control.json");
                        string session = Value.Text(control, "session");
                        Dictionary<string, object> result = api.Call("state", new { session = session }, false).GetAwaiter().GetResult();
                        Dictionary<string, object> recent = api.Call("gallery", new { session = session }, false).GetAwaiter().GetResult();
                        api.Write("floating-smoke.json", new { success = true, session = session, models = Value.List(result, "models").Count, jobs = Value.List(recent, "jobs").Count });
                    }
                    return 0;
                }
                bool created;
                string identity = "Local\\ArtClawFloating-" + Convert.ToBase64String(Encoding.UTF8.GetBytes(directory.ToLowerInvariant())).Replace('/', '_').Replace('\\', '_');
                using (Mutex mutex = new Mutex(true, identity, out created)) { if (!created) return 0; return new FloatingApp(directory, interfaceTest, popupTest).Run(); }
            } catch (Exception cause) {
                File.AppendAllText(System.IO.Path.Combine(directory, "floating.log"), DateTime.UtcNow.ToString("o") + " " + cause + Environment.NewLine);
                return 1;
            }
        }
    }
}
