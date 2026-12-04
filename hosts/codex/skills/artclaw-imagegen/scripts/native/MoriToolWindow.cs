using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;

namespace ArtClawFloating {
    sealed partial class MoriToolWindow {
        const string FavoritesCategory="\u0001";
        readonly Func<object,Task<Dictionary<string,object>>> call;
        readonly Api preferences;
        readonly Dictionary<string,object> state;
        readonly JavaScriptSerializer json=new JavaScriptSerializer {MaxJsonLength=16*1024*1024};
        readonly List<Dictionary<string,object>> tools=new List<Dictionary<string,object>>();
        readonly HashSet<string> favorites=new HashSet<string>();
        readonly Dictionary<string,object> values=new Dictionary<string,object>();
        readonly Dictionary<string,FrameworkElement> editors=new Dictionary<string,FrameworkElement>();
        readonly Dictionary<string,StackPanel> fieldRows=new Dictionary<string,StackPanel>();
        readonly Dictionary<string,TextBlock> fieldLabels=new Dictionary<string,TextBlock>();
        readonly HashSet<string> conditionInputs=new HashSet<string>();
        Dictionary<string,object> tool,preparation;
        Grid sheet;
        ScrollViewer scroll;
        StackPanel catalog,entries,detail,form,prepared;
        TextBox search,analysisIds;
        TextBlock title,notice;
        Button back,reload,prepare;
        string category="";
        int navigation,conditionRevision;
        bool catalogLoading,detailOpen,loaded,busy;

        string CanvasId { get {return Value.Text(state,"canvasId");} }
        public bool NativeDialogOpen { get; private set; }

        internal T RunNativeDialog<T>(Func<T> show){
            NativeDialogOpen=true;
            try{
                return show();
            }finally{
                try{
                    var owner=sheet==null?null:Window.GetWindow(sheet);
                    if(owner!=null&&owner.IsVisible&&!owner.IsActive)owner.Activate();
                }finally{NativeDialogOpen=false;}
            }
        }

        public MoriToolWindow(Func<object,Task<Dictionary<string,object>>> caller, Dictionary<string,object> settings, Api storage=null) {
            call=caller;
            state=new Dictionary<string,object>(settings);
            preferences=storage;
            if(preferences!=null)try{
                foreach(var id in Value.List(preferences.Read("mori-tool-favorites.json"),"ids"))favorites.Add(Convert.ToString(id));
            }catch(IOException){}catch(ArgumentException){}
        }

        public FrameworkElement AsSheet(Action close){
            sheet=new Grid {ClipToBounds=true};
            sheet.SetResourceReference(Panel.BackgroundProperty,"DshBg");
            sheet.RowDefinitions.Add(new RowDefinition {Height=GridLength.Auto});
            sheet.RowDefinitions.Add(new RowDefinition {Height=GridLength.Auto});
            sheet.RowDefinitions.Add(new RowDefinition());
            var header=new DockPanel {Margin=new Thickness(0,0,0,8)};
            back=ButtonOf("×","关闭智能工具",delegate {
                if(detailOpen)ShowCatalog();
                else close();
            });
            back.Width=28;
            DockPanel.SetDock(back,Dock.Left);
            header.Children.Add(back);
            reload=ButtonOf("↻","刷新工具目录",async delegate {await LoadCatalog(true);});
            reload.Width=28;
            DockPanel.SetDock(reload,Dock.Right);
            header.Children.Add(reload);
            title=TextOf("智能工具","Fg",13);
            title.FontWeight=FontWeights.SemiBold;
            title.Margin=new Thickness(8,0,6,0);
            title.MaxHeight=42;
            header.Children.Add(title);
            sheet.Children.Add(header);
            notice=TextOf("","Dim",11);
            notice.Margin=new Thickness(0,0,6,8);
            SetNotice("");
            Grid.SetRow(notice,1);
            sheet.Children.Add(notice);
            scroll=new ScrollViewer {VerticalScrollBarVisibility=ScrollBarVisibility.Auto,HorizontalScrollBarVisibility=ScrollBarVisibility.Disabled};
            scroll.AddHandler(ScrollViewer.ScrollChangedEvent,new ScrollChangedEventHandler(delegate(object sender,ScrollChangedEventArgs args){
                if(args.VerticalChange!=0||args.HorizontalChange!=0)HideAssetPreview();
            }));
            Grid.SetRow(scroll,2);
            sheet.Children.Add(scroll);
            catalog=new StackPanel {Margin=new Thickness(0,0,6,0)};
            search=new TextBox {Tag="搜索名称、描述或分类",Margin=new Thickness(0,0,0,8)};
            AutomationProperties.SetName(search,"搜索智能工具");
            search.TextChanged+=delegate {RenderCatalog();scroll.ScrollToTop();};
            catalog.Children.Add(search);
            entries=new StackPanel();
            catalog.Children.Add(entries);
            sheet.Loaded+=async delegate {if(!loaded){loaded=true;await LoadCatalog(false);}};
            sheet.Unloaded+=delegate {navigation++;conditionRevision++;HideAssetPreview();};
            ShowCatalog();
            return sheet;
        }

        void SetNotice(string message,bool problem=false){
            notice.Text=message;
            if(problem)notice.Foreground=Brushes.LightSalmon;
            else notice.SetResourceReference(TextBlock.ForegroundProperty,"DshDim");
            notice.Visibility=message==""?Visibility.Collapsed:Visibility.Visible;
        }

        static TextBlock TextOf(string text,string color,double size=11){
            var label=new TextBlock {Text=text,FontSize=size,TextWrapping=TextWrapping.Wrap,VerticalAlignment=VerticalAlignment.Center};
            label.SetResourceReference(TextBlock.ForegroundProperty,"Dsh"+color);
            return label;
        }

        static Button ButtonOf(object content,string label,RoutedEventHandler click){
            var button=new Button {Content=content,MinHeight=28,Padding=new Thickness(7,4,7,4)};
            AutomationProperties.SetName(button,label);
            button.Click+=click;
            return button;
        }

        static string TitleOf(Dictionary<string,object> row){
            string name=Value.Text(row,"title");
            return name==""?Value.Text(row,"id"):name;
        }

        static string CategoryOf(Dictionary<string,object> row){
            string name=Value.Text(row,"category");
            return name==""?"其他":name;
        }

        async Task LoadCatalog(bool fresh){
            if(catalogLoading)return;
            catalogLoading=true;
            reload.IsEnabled=false;
            if(tools.Count==0)RenderCatalog();
            try{
                var result=await call(new {action="tools",fresh});
                tools.Clear();
                foreach(var row in Value.List(result,"tools")){
                    var item=Value.Map(row);
                    if(Value.Text(item,"id")!="")tools.Add(item);
                }
                if(!detailOpen)SetNotice("");
            }catch(Exception cause){if(!detailOpen)SetNotice(cause.Message,true);}
            finally{
                catalogLoading=false;
                reload.IsEnabled=true;
                if(!detailOpen)RenderCatalog();
            }
        }

        void ShowCatalog(){
            navigation++;
            conditionRevision++;
            detailOpen=false;
            busy=false;
            HideAssetPreview();
            tool=null;
            preparation=null;
            back.Content="×";
            back.IsEnabled=true;
            AutomationProperties.SetName(back,"关闭智能工具");
            title.Text="智能工具";
            reload.Visibility=Visibility.Visible;
            scroll.Content=catalog;
            scroll.ScrollToTop();
            SetNotice("");
            RenderCatalog();
        }

        void RenderCatalog(){
            if(entries==null)return;
            entries.Children.Clear();
            if(catalogLoading&&tools.Count==0){entries.Children.Add(TextOf("正在读取 Mori 工具…","Dim"));return;}
            string query=search.Text.Trim();
            if(query==""&&category==""){
                if(tools.Count==0){entries.Children.Add(TextOf("暂无工具目录，可点击右上角刷新。","Dim"));return;}
                var groups=new Dictionary<string,int>();
                foreach(var row in tools){
                    string key=CategoryOf(row);
                    groups[key]=groups.ContainsKey(key)?groups[key]+1:1;
                }
                AddCategory(FavoritesCategory,"★  收藏",tools.FindAll(row=>favorites.Contains(Value.Text(row,"id"))).Count);
                foreach(var group in groups)AddCategory(group.Key,group.Key,group.Value);
                return;
            }
            if(query==""){
                var up=ButtonOf("‹  全部分类","返回全部分类",delegate {category="";RenderCatalog();scroll.ScrollToTop();});
                up.HorizontalAlignment=HorizontalAlignment.Left;
                up.Margin=new Thickness(0,0,0,6);
                entries.Children.Add(up);
            }
            int matches=0;
            foreach(var row in tools){
                string id=Value.Text(row,"id");
                if(query!=""){
                    if((TitleOf(row)+" "+Value.Text(row,"description")+" "+CategoryOf(row)).IndexOf(query,StringComparison.OrdinalIgnoreCase)<0)continue;
                }else if(category==FavoritesCategory?!favorites.Contains(id):category!=CategoryOf(row))continue;
                AddToolCard(row);
                matches++;
            }
            if(matches==0)entries.Children.Add(TextOf(query!=""?"未找到匹配工具":category==FavoritesCategory?"还没有收藏的工具":"这个分类暂无工具","Dim"));
        }

        void AddCategory(string key,string label,int count){
            var text=new DockPanel();
            var badge=TextOf(count.ToString(CultureInfo.InvariantCulture),"Dim");
            DockPanel.SetDock(badge,Dock.Right);
            text.Children.Add(badge);
            text.Children.Add(TextOf(label,"Fg",11.5));
            var card=ButtonOf(text,label,delegate {category=key;RenderCatalog();scroll.ScrollToTop();});
            card.HorizontalContentAlignment=HorizontalAlignment.Stretch;
            card.MinHeight=36;
            card.Margin=new Thickness(0,0,0,5);
            entries.Children.Add(card);
        }

        void AddToolCard(Dictionary<string,object> row){
            string id=Value.Text(row,"id"),name=TitleOf(row),description=Value.Text(row,"description");
            var line=new DockPanel {Margin=new Thickness(0,0,0,5)};
            var star=ButtonOf(favorites.Contains(id)?"★":"☆","收藏或取消收藏 "+name,delegate {
                if(!favorites.Add(id))favorites.Remove(id);
                try{if(preferences!=null)preferences.Write("mori-tool-favorites.json",new {ids=new List<string>(favorites)});}
                catch(Exception cause){SetNotice(cause.Message,true);}
                RenderCatalog();
            });
            star.Width=30;
            star.Margin=new Thickness(4,0,0,0);
            if(favorites.Contains(id))star.Foreground=Brushes.Gold;
            DockPanel.SetDock(star,Dock.Right);
            line.Children.Add(star);
            var caption=new StackPanel();
            var nameLabel=CardLine(name,"Fg",11.5);
            nameLabel.FontWeight=FontWeights.SemiBold;
            caption.Children.Add(nameLabel);
            if(description!=""){
                caption.Children.Add(CardLine(description,"Dim",10.5));
            }
            var card=ButtonOf(caption,name,async delegate {await OpenTool(id,name);});
            card.HorizontalContentAlignment=HorizontalAlignment.Stretch;
            card.MinHeight=40;
            line.Children.Add(card);
            entries.Children.Add(line);
        }

        static TextBlock CardLine(string text,string color,double size){
            var label=TextOf(Regex.Replace(text,@"\s+"," ").Trim(),color,size);
            label.TextWrapping=TextWrapping.NoWrap;
            label.TextTrimming=TextTrimming.CharacterEllipsis;
            return label;
        }

        async Task OpenTool(string id,string name){
            int request=++navigation;
            detailOpen=true;
            ClearAssetState();
            back.Content="‹";
            AutomationProperties.SetName(back,"返回工具目录");
            reload.Visibility=Visibility.Collapsed;
            title.Text=name;
            detail=new StackPanel {Margin=new Thickness(0,0,6,0)};
            scroll.Content=detail;
            scroll.ScrollToTop();
            SetNotice("正在读取工具参数…");
            try{
                var result=await call(new {action="tool",toolId=id});
                if(request!=navigation)return;
                tool=Value.Map(result,"tool");
                if(Value.Text(tool,"id")!=id)throw new InvalidOperationException("Mori 未返回此工具的详情");
                var fields=Value.List(result,"fields");
                if(fields.Count==0&&Value.List(tool,"inputs").Count>0){
                    result=await call(new {action="form",tool});
                    if(request!=navigation)return;
                    fields=Value.List(result,"fields");
                }
                BuildDetail(fields);
                SetNotice(CanvasId==""?"请返回生图参数选择或新建画布，再准备方案。":"");
            }catch(Exception cause){if(request==navigation)SetNotice(cause.Message,true);}
        }

        void BuildDetail(List<object> fields){
            string description=Value.Text(tool,"description");
            if(description!=""){
                var label=TextOf(description,"Dim");
                label.Margin=new Thickness(0,0,0,5);
                detail.Children.Add(label);
                if(description.Length>120){
                    label.MaxHeight=52;
                    var more=ButtonOf("展开说明","展开或收起说明",delegate(object sender,RoutedEventArgs args){
                        bool expand=label.MaxHeight<100;
                        label.MaxHeight=expand?Double.PositiveInfinity:52;
                        ((Button)sender).Content=expand?"收起说明":"展开说明";
                    });
                    more.HorizontalAlignment=HorizontalAlignment.Left;
                    detail.Children.Add(more);
                }
            }
            values.Clear();
            foreach(var item in Value.Map(tool,"defaults"))values[item.Key]=item.Value;
            editors.Clear();
            fieldRows.Clear();
            fieldLabels.Clear();
            conditionInputs.Clear();
            form=new StackPanel();
            detail.Children.Add(form);
            foreach(var raw in fields){
                var field=Value.Map(raw);
                string id=Value.Text(field,"id");
                if(id==""||fieldRows.ContainsKey(id))continue;
                values[id]=Value.Get(field,"value");
                foreach(string condition in new[]{"visibleWhen","disabledWhen","requiredWhen"})TrackCondition(Value.Map(field,condition));
                AddField(field);
            }
            ApplyConditions(fields);
            analysisIds=null;
            if(Value.Boolean(tool,"hasAnalysis")||Value.List(tool,"analysisTasks").Count>0)BuildAnalysis();
            prepared=new StackPanel();
            detail.Children.Add(prepared);
            prepare=ButtonOf("准备方案","准备方案，不生成图片",async delegate {await Prepare();});
            prepare.Margin=new Thickness(0,10,0,0);
            prepare.IsEnabled=CanvasId!="";
            prepare.SetResourceReference(Control.BorderBrushProperty,"DshAccent");
            detail.Children.Add(prepare);
        }

        void BuildAnalysis(){
            var section=new StackPanel {Margin=new Thickness(0,8,0,0)};
            section.Children.Add(TextOf("先在聊天中完成识别，再粘贴识别结果 ID。","Dim"));
            analysisIds=new TextBox {Tag="识别结果 ID（用逗号分隔）",Margin=new Thickness(0,4,0,4)};
            analysisIds.TextChanged+=delegate {InvalidatePreparation();};
            section.Children.Add(analysisIds);
            var analyze=ButtonOf("复制识别请求","复制识别请求",delegate {
                string request=json.Serialize(new {toolId=Value.Text(tool,"id"),canvasId=CanvasId,values});
                Copy("请用 Mori 智能工具执行必要的前置识别。以下 JSON 是表单数据。按实际 MCP 参数和预算规则执行，返回真实 analysisRunIds，暂不生成图片。\n"+request);
            });
            analyze.IsEnabled=CanvasId!="";
            section.Children.Add(analyze);
            detail.Children.Add(section);
        }

        void Copy(string text){
            try{Clipboard.SetText(text);SetNotice("已复制，粘贴到要接收结果的聊天。");}
            catch(Exception cause){SetNotice(cause.Message,true);}
        }

        void InvalidatePreparation(){
            if(preparation==null)return;
            preparation=null;
            prepared.Children.Clear();
            prepare.Content="准备方案";
        }

        async Task Prepare(){
            if(busy||CanvasId=="")return;
            InvalidatePreparation();
            SetBusy(true);
            SetNotice("正在准备方案…");
            try{
                var ids=analysisIds==null?new string[0]:analysisIds.Text.Split(new[]{',','，',' ','\r','\n'},StringSplitOptions.RemoveEmptyEntries);
                var result=await call(new {action="prepare-tool",canvasId=CanvasId,toolId=Value.Text(tool,"id"),values=new Dictionary<string,object>(values),analysisRunIds=ids});
                if(String.IsNullOrEmpty(Value.Text(result,"preparationId")))throw new InvalidOperationException("平台未返回可执行的方案 ID");
                preparation=result;
                ShowPreparation(result);
                SetNotice("");
            }catch(Exception cause){SetNotice(cause.Message,true);}
            finally{SetBusy(false);}
        }

        void SetBusy(bool active){
            busy=active;
            back.IsEnabled=!active;
            if(form!=null)form.IsEnabled=!active;
            if(analysisIds!=null)analysisIds.IsEnabled=!active;
            if(prepare!=null)prepare.IsEnabled=!active&&CanvasId!="";
            if(active)HideAssetPreview();
        }

        void ShowPreparation(Dictionary<string,object> result){
            string points=Value.Text(Value.Map(result,"quote"),"totalPoints");
            if(points=="")points=Value.Text(result,"totalPoints");
            var body=new StackPanel();
            body.Children.Add(TextOf("预计消耗  "+(points==""?"—":points+" 积分"),"Fg",12));
            var settings=Value.Map(result,"settings");
            var parts=new List<string>();
            foreach(string key in new[]{"model","aspect","resolution","quality","count"}){
                string value=Value.Text(settings,key);
                if(value!="")parts.Add(key=="count"?value+" 张":value);
            }
            if(parts.Count>0)body.Children.Add(TextOf("工具参数  "+String.Join(" · ",parts),"Dim"));
            string prompt=Value.Text(result,"prompt");
            if(prompt!=""){
                var promptText=new TextBox {Text=prompt,IsReadOnly=true,TextWrapping=TextWrapping.Wrap,MaxHeight=158,VerticalScrollBarVisibility=ScrollBarVisibility.Auto};
                var expand=ButtonOf("查看方案提示词","查看或收起方案提示词",delegate(object sender,RoutedEventArgs args){
                    bool open=promptText.Visibility!=Visibility.Visible;
                    promptText.Visibility=open?Visibility.Visible:Visibility.Collapsed;
                    ((Button)sender).Content=open?"收起方案提示词":"查看方案提示词";
                });
                expand.Margin=new Thickness(0,5,0,3);
                promptText.Visibility=Visibility.Collapsed;
                body.Children.Add(expand);
                body.Children.Add(promptText);
            }
            var copy=ButtonOf("复制执行指令","复制方案执行指令",delegate {
                var request=new {preparationId=Value.Text(result,"preparationId"),canvasId=CanvasId,totalPoints=points};
                Copy("使用 Mori 执行这版已准备的智能工具方案，按全局预算和长任务规则处理，把图片逐张返回本聊天。方案："+json.Serialize(request));
            });
            copy.SetResourceReference(Control.BorderBrushProperty,"DshAccent");
            copy.Margin=new Thickness(0,6,0,4);
            body.Children.Add(copy);
            body.Children.Add(TextOf("在要接收结果的聊天中粘贴发送。","Dim",10.5));
            var card=new Border {Child=body,CornerRadius=new CornerRadius(9),BorderThickness=new Thickness(1),Padding=new Thickness(9),Margin=new Thickness(0,9,0,0)};
            card.SetResourceReference(Border.BackgroundProperty,"DshBg2");
            card.SetResourceReference(Border.BorderBrushProperty,"DshLine");
            prepared.Children.Add(card);
            prepare.Content="重新准备方案";
        }

        public async Task VerifyFixture(string directory){
            var frame=AsSheet(delegate {});
            await LoadCatalog(false);
            if(tools.Count==0||entries.Children.Count<2)throw new Exception("工具目录未显示分类");
            var first=tools[0];
            search.Text=TitleOf(first);
            var cardRow=entries.Children[0] as DockPanel;
            if(cardRow==null)throw new Exception("搜索没有显示工具卡片");
            var card=(Button)cardRow.Children[1];
            var summary=(TextBlock)((StackPanel)card.Content).Children[1];
            RenderFixture(frame,Path.Combine(directory,"native-mori-tool-search.png"));
            if(summary.Text.Contains("\n")||summary.Text.Contains("\r")||summary.ActualHeight>20||card.ActualHeight>46)
                throw new Exception("多段说明撑高了工具卡片");
            await OpenTool(Value.Text(first,"id"),TitleOf(first));
            if(fieldRows["target"].Visibility!=Visibility.Collapsed)throw new Exception("条件字段未隐藏");
            ((ComboBox)editors["kind"]).SelectedIndex=1;
            var condition=await call(new {action="form",tool,values});
            ApplyConditions(Value.List(condition,"fields"));
            if(fieldRows["target"].Visibility!=Visibility.Visible||!editors.ContainsKey("future"))throw new Exception("条件字段或未知控件被丢弃");
            ((TextBox)editors["target"]).Text="logo";
            var config=(StackPanel)editors["designConfig"];
            var toggle=(Button)config.Children[1];
            toggle.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
            if(Value.Boolean(Value.Map(values,"designConfig"),"keep")||Value.Text(values,"target")!="logo")throw new Exception("编辑一项配置改变了其他字段");
            var tags=(WrapPanel)editors["tags"];
            var range=(StackPanel)editors["strength"];
            if(ItemsOf(Value.Get(values,"tags")).Count!=2||tags.Children.Count!=3||((Slider)range.Children[1]).Value!=50)
                throw new Exception("多选或滑块丢失了平台默认值");
            RenderFixture(frame,Path.Combine(directory,"native-mori-tools.png"));
            ShowCatalog();
            search.Clear();
            RenderFixture(frame,Path.Combine(directory,"native-mori-tool-catalog.png"));
        }

        static void RenderFixture(FrameworkElement frame,string path){
            frame.Measure(new Size(360,560));
            frame.Arrange(new Rect(0,0,360,560));
            frame.UpdateLayout();
            var bitmap=new System.Windows.Media.Imaging.RenderTargetBitmap(360,560,96,96,PixelFormats.Pbgra32);
            bitmap.Render(frame);
            var encoder=new System.Windows.Media.Imaging.PngBitmapEncoder();
            encoder.Frames.Add(System.Windows.Media.Imaging.BitmapFrame.Create(bitmap));
            using(var file=File.Create(path))encoder.Save(file);
        }
    }
}
