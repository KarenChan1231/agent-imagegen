using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;

namespace ArtClawFloating {
    sealed partial class FloatingApp {
        StackPanel canvasSection,channelSection,qualitySection,artResolution,moriResolution;
        ComboBox canvasPicker;TextBox canvasName,originalDirectory;
        Slider resolutionSlider,qualitySlider;TextBlock moriNotice,qualityValue;
        Button canvasRefresh,canvasCreate;
        Dictionary<string,object> moriQuote=new Dictionary<string,object>();
        string quotedSettings="";DateTime lastMoriQuote=DateTime.MinValue;
        readonly string[] qualityNames={"低","中","高","超高","极致"};
        readonly Dictionary<string,string> canvasNames=new Dictionary<string,string>(),canvasLabels=new Dictionary<string,string>();

        string MoriKey(){return Value.Text(state,"model")+":"+Value.Text(state,"ratio")+":"+Value.Text(state,"resolution")+":"+Value.Text(state,"quality")+":"+Value.Text(state,"count");}
        double MoriEstimate(){return quotedSettings==MoriKey()&&Value.Get(moriQuote,"totalPoints")!=null?Value.Number(moriQuote,"totalPoints",-1):-1;}
        Task<Dictionary<string,object>> Mori(object payload){return api.Call("mori",payload,true);}

        void BuildProviderControls(StackPanel root){
            var platform=DshField(root,"");platform.Children.Add(Segments("platform",new string[]{"artclaw","mori"},new string[]{"artclaw","mori"}));
            providerHint=DshText("",10,"Faint");providerHint.Margin=new Thickness(2,7,2,0);platform.Children.Add(providerHint);
            canvasSection=DshField(root,"画布");
            moriNotice=DshText("",10,"Dim");moriNotice.Foreground=Brush("#E8B877");moriNotice.Visibility=Visibility.Collapsed;canvasSection.Children.Add(moriNotice);
            canvasName=new TextBox {Height=28,Tag="画布名，留空就用任务名",Margin=new Thickness(0,0,0,7)};
            canvasName.LostKeyboardFocus+=async delegate {if(!rendering&&!canvasName.IsReadOnly&&canvasName.Text!=Value.Text(state,"canvasName"))await Patch("canvasName",canvasName.Text);};canvasSection.Children.Add(canvasName);
            var row=new Grid();row.ColumnDefinitions.Add(new ColumnDefinition());row.ColumnDefinitions.Add(new ColumnDefinition {Width=new GridLength(28)});row.ColumnDefinitions.Add(new ColumnDefinition {Width=new GridLength(28)});
            canvasPicker=new ComboBox {MinHeight=30,Margin=new Thickness(0,0,6,0),MaxDropDownHeight=180};
            canvasPicker.Items.Add(new ComboBoxItem {Content="新建画布",Tag=""});canvasPicker.SelectedIndex=0;
            canvasPicker.SelectionChanged+=async delegate {if(!rendering&&canvasPicker.SelectedItem!=null)await Patch("canvasId",((ComboBoxItem)canvasPicker.SelectedItem).Tag);};row.Children.Add(canvasPicker);
            canvasCreate=Action("+","按这个名字立刻新建画布",async delegate {try{canvasCreate.IsEnabled=false;await Mori(new {action="create-canvas",name=String.IsNullOrWhiteSpace(canvasName.Text)?"Codex 生图任务 "+DateTime.Now.ToString("MMdd-HHmm"):canvasName.Text});await Refresh();await ReloadCanvases(true);}catch(Exception cause){ShowError(cause);}finally{Render();}});
            canvasCreate.Height=30;canvasCreate.Width=26;canvasCreate.FontSize=18;canvasCreate.Padding=new Thickness(0);canvasCreate.Margin=new Thickness(0,0,3,0);Grid.SetColumn(canvasCreate,1);row.Children.Add(canvasCreate);
            canvasRefresh=Action("⟳","刷新画布",async delegate {await ReloadCanvases(true);});canvasRefresh.Height=30;canvasRefresh.Width=26;canvasRefresh.FontSize=16;canvasRefresh.Padding=new Thickness(0);Grid.SetColumn(canvasRefresh,2);row.Children.Add(canvasRefresh);
            canvasSection.Children.Add(row);canvasStatus=DshText("",10.5,"Faint");canvasStatus.Margin=new Thickness(0,7,0,0);canvasSection.Children.Add(canvasStatus);
            smartEntry=DshField(root,"");var smart=Action("","Mori 智能工具",delegate {ShowToolSheet();});var smartLabel=new StackPanel {Orientation=Orientation.Horizontal};var bolt=DshText("⚡",13,"Dim");bolt.Foreground=Brush("#FF753A");bolt.Margin=new Thickness(0,0,7,0);smartLabel.Children.Add(bolt);smartLabel.Children.Add(DshText("智能工具",11.5,"Dim"));smart.Content=smartLabel;smart.Height=30;smart.HorizontalContentAlignment=HorizontalAlignment.Left;smartEntry.Children.Add(smart);
        }
        StackPanel smartEntry;
        void BuildProviderResolution(StackPanel root){
            artResolution=DshField(root,"分辨率");var art=Choices("resolution",new string[]{"auto","1k","2k","4k"},new string[]{"自动","1K","2K","4K"},4,false);art.Margin=new Thickness(-3,0,-3,0);foreach(var button in groups["resolution"]){button.Height=46;button.Margin=new Thickness(3,0,3,0);}artResolution.Children.Add(art);
            moriResolution=DshField(root,"分辨率");resolutionValue=DshText("2K",11,"Fg");resolutionValue.FontWeight=FontWeights.SemiBold;moriResolution.Children.Add(resolutionValue);
            resolutionSlider=new Slider {Minimum=0,Maximum=2,TickFrequency=1,IsSnapToTickEnabled=true,Margin=new Thickness(2,4,2,2)};
            resolutionSlider.ValueChanged+=async delegate {if(!rendering)await Patch("resolution",new string[]{"1k","2k","4k"}[(int)resolutionSlider.Value]);};moriResolution.Children.Add(resolutionSlider);
            var ticks=new Grid();ticks.ColumnDefinitions.Add(new ColumnDefinition());ticks.ColumnDefinitions.Add(new ColumnDefinition());ticks.ColumnDefinitions.Add(new ColumnDefinition());
            for(int i=0;i<3;i++){var label=DshText(new string[]{"1K","2K","4K"}[i],9,"Faint");label.HorizontalAlignment=i==0?HorizontalAlignment.Left:i==1?HorizontalAlignment.Center:HorizontalAlignment.Right;Grid.SetColumn(label,i);ticks.Children.Add(label);}moriResolution.Children.Add(ticks);
        }
        void BuildProviderChannel(StackPanel root){
            qualitySection=DshField(root,"质量");qualityValue=DshText("",11,"Fg");qualitySection.Children.Add(qualityValue);
            qualitySlider=new Slider {Minimum=0,Maximum=4,TickFrequency=1,IsSnapToTickEnabled=true,Margin=new Thickness(2,4,2,2)};
            qualitySlider.ValueChanged+=async delegate {if(rendering)return;var qualities=Value.List(ActiveModel(),"qualities");int index=(int)qualitySlider.Value;if(index<qualities.Count)await Patch("quality",qualities[index]);};qualitySection.Children.Add(qualitySlider);
            qualityTicks=new System.Windows.Controls.Primitives.UniformGrid();qualitySection.Children.Add(qualityTicks);
            channelSection=DshField(root,"渠道");var channels=Choices("mode",new string[]{"speed","quality"},new string[]{"低价慢速","官方快速"},2,false);channels.Margin=new Thickness(-3,0,-3,0);foreach(var button in groups["mode"]){button.Height=46;button.Margin=new Thickness(3,0,3,0);}channelSection.Children.Add(channels);
        }
        System.Windows.Controls.Primitives.UniformGrid qualityTicks;
        void RenderProvider(){
            bool isMori=Value.Text(state,"platform")=="mori",manual=Value.Text(state,"policy")!="auto";
            canvasSection.Visibility=isMori?Visibility.Visible:Visibility.Collapsed;smartEntry.Visibility=canvasSection.Visibility;styleSection.Visibility=canvasSection.Visibility;
            moriResolution.Visibility=isMori?Visibility.Visible:Visibility.Collapsed;artResolution.Visibility=isMori?Visibility.Collapsed:Visibility.Visible;channelSection.Visibility=isMori?Visibility.Collapsed:Visibility.Visible;
            var model=ActiveModel();var qualities=Value.List(model,"qualities");qualitySection.Visibility=isMori&&qualities.Count>0?Visibility.Visible:Visibility.Collapsed;
            qualitySlider.Maximum=Math.Max(0,qualities.Count-1);qualitySlider.IsEnabled=manual;qualitySection.Opacity=manual?1:.42;
            qualityTicks.Children.Clear();qualityTicks.Columns=Math.Max(1,qualities.Count);
            for(int i=0;i<qualities.Count;i++){string id=Convert.ToString(qualities[i]);int at=Array.IndexOf(new string[]{"low","medium","high","xhigh","max"},id);var label=DshText(at>=0?qualityNames[at]:id,9,"Faint");label.HorizontalAlignment=i==0?HorizontalAlignment.Left:i==qualities.Count-1?HorizontalAlignment.Right:HorizontalAlignment.Center;qualityTicks.Children.Add(label);if(id==Value.Text(state,"quality"))qualitySlider.Value=i;}
            int selectedQuality=Array.IndexOf(new string[]{"low","medium","high","xhigh","max"},Value.Text(state,"quality"));qualityValue.Text=selectedQuality>=0?qualityNames[selectedQuality]:Value.Text(state,"quality");
            string res=Value.Text(state,"resolution");resolutionSlider.Value=res=="4k"?2:res=="2k"?1:0;resolutionValue.Text=res.ToUpperInvariant();resolutionSlider.IsEnabled=manual&&Value.List(model,"resolutions").Count>1;moriResolution.Opacity=manual?1:.42;
            if(!canvasPicker.IsDropDownOpen){bool found=false;foreach(ComboBoxItem item in canvasPicker.Items)if(Convert.ToString(item.Tag)==Value.Text(state,"canvasId")){canvasPicker.SelectedItem=item;found=true;break;}if(!found&&!String.IsNullOrEmpty(Value.Text(state,"canvasId"))){var pinned=new ComboBoxItem {Content=canvasLabels.ContainsKey(Value.Text(state,"canvasId"))?canvasLabels[Value.Text(state,"canvasId")]:Value.Text(state,"canvasId"),Tag=Value.Text(state,"canvasId")};canvasPicker.Items.Add(pinned);canvasPicker.SelectedItem=pinned;}}
            string canvasId=Value.Text(state,"canvasId");bool pinnedCanvas=!String.IsNullOrEmpty(canvasId);canvasName.IsReadOnly=pinnedCanvas;
            if(!canvasName.IsKeyboardFocusWithin)canvasName.Text=pinnedCanvas?(canvasNames.ContainsKey(canvasId)?canvasNames[canvasId]:canvasId):Value.Text(state,"canvasName");
            canvasName.Foreground=(Brush)FindResource(pinnedCanvas?"DshDim":"DshFg");
            canvasStatus.Text=pinnedCanvas?"已指定 · "+(canvasLabels.ContainsKey(canvasId)?canvasLabels[canvasId]:canvasId):"将新建 · "+(String.IsNullOrWhiteSpace(canvasName.Text)?"以本任务命名":canvasName.Text);
            canvasCreate.IsEnabled=providerAvailable&&!pinnedCanvas;
            if(!originalDirectory.IsKeyboardFocusWithin)originalDirectory.Text=Value.Text(state,"saveDir");
        }
        bool providerAvailable;
        async Task RefreshProvider(){
            if(Value.Text(state,"platform")!="mori")return;
            try{
                var status=await Mori(new {action="status"});providerAvailable=Value.Boolean(status,"direct");canvasRefresh.IsEnabled=providerAvailable;
                moriNotice.Text=providerAvailable?"":Value.Text(status,"reason");moriNotice.Visibility=String.IsNullOrEmpty(moriNotice.Text)?Visibility.Collapsed:Visibility.Visible;
                if(providerAvailable&&!testMode&&loadedCanvasProvider!="mori"){loadedCanvasProvider="mori";await ReloadCanvases(false);await LoadStyles(false);}
                string key=MoriKey();
                if(providerAvailable&&(key!=quotedSettings||(DateTime.UtcNow-lastMoriQuote).TotalSeconds>60)){
                    lastMoriQuote=DateTime.UtcNow;quotedSettings=key;
                    try{var quote=await Mori(new {action="quote"});if(key==MoriKey())moriQuote=quote;}catch(Exception cause){moriQuote.Clear();moriNotice.Text=cause.Message;moriNotice.Visibility=Visibility.Visible;}
                }
            }catch(Exception cause){moriNotice.Text=cause.Message;moriNotice.Visibility=Visibility.Visible;}
        }
        async Task ReloadCanvases(bool fresh){
            bool wasRendering=rendering;
            try{
                var result=await Mori(new {action="canvases",fresh=fresh});rendering=true;canvasPicker.Items.Clear();canvasPicker.Items.Add(new ComboBoxItem {Content="新建画布",Tag=""});canvasNames.Clear();canvasLabels.Clear();
                foreach(var raw in Value.List(result,"canvases")){var row=Value.Map(raw);if(Value.Get(row,"deletedAt")!=null)continue;string id=Value.Text(row,"id");canvasNames[id]=Value.Text(row,"name");string label=canvasNames[id]+" · "+CanvasAge(Value.Text(row,"updatedAt"));canvasLabels[id]=label;if(id==Value.Text(result,"defaultCanvasId"))label+=" · 默认";canvasPicker.Items.Add(new ComboBoxItem {Content=label,Tag=id});}
            }catch(Exception cause){ShowError(cause);}finally{rendering=wasRendering;if(!rendering)Render();}
        }
        static string CanvasAge(string value){DateTimeOffset stamp;if(!DateTimeOffset.TryParse(value,out stamp))return value;var span=DateTimeOffset.UtcNow-stamp.ToUniversalTime();if(span.TotalMinutes<1)return "刚刚改过";if(span.TotalHours<1)return (int)span.TotalMinutes+" 分钟前改过";if(span.TotalDays<1)return (int)span.TotalHours+" 小时前改过";if(span.TotalDays<7)return (int)span.TotalDays+" 天前改过";return stamp.ToLocalTime().ToString("MM-dd");}
    }
}
