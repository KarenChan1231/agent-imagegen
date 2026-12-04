using System;
using System.Collections.Generic;
using System.IO;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Effects;
using System.Windows.Media.Imaging;

namespace ArtClawFloating {
    sealed partial class FloatingApp {
        Border panelFrame,styleListFrame;
        Grid panelLayers;
        StackPanel panelStack,styleSection,styleRows;
        TextBlock panelTitle,providerHint,canvasStatus,parameterSummary,resolutionValue,stylePickerLabel;
        TextBox styleSearch;
        Button stylePicker;
        UniformGrid ratioGrid;
        FrameworkElement toolSheet;
        MoriToolWindow toolView;
        readonly List<Dictionary<string,object>> libraryStyles=new List<Dictionary<string,object>>();
        readonly Dictionary<string,BitmapImage> stylePreviews=new Dictionary<string,BitmapImage>();
        string activeTheme="",stylesError="",loadedCanvasProvider="";
        bool styleOpen,loadingStyles;
        Border stylePreviewCard;
        Image stylePreviewImage;
        TextBlock stylePreviewDescription;
        Button stylePreviewAnchor;
        readonly Dictionary<Button,string> styleChoices=new Dictionary<Button,string>();
        string renderedStyleQuery;
        int styleRevision,renderedStyleRevision=-1,styleHoverRevision;
        DateTime lastStyleLoad=DateTime.MinValue;

        // Palette, sizes and order follow DSH 0.12.9 client.js (59e04e7).
        const string DshThemeMarkup=@"<ResourceDictionary xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation' xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml'>
          <Style TargetType='Button'>
            <Setter Property='Foreground' Value='{DynamicResource DshDim}'/><Setter Property='Background' Value='{DynamicResource DshBg2}'/><Setter Property='BorderBrush' Value='{DynamicResource DshLine}'/><Setter Property='BorderThickness' Value='1'/><Setter Property='Padding' Value='9,6'/><Setter Property='FontSize' Value='11.5'/><Setter Property='Cursor' Value='Hand'/><Setter Property='FocusVisualStyle' Value='{x:Null}'/>
            <Setter Property='Template'><Setter.Value><ControlTemplate TargetType='Button'><Border x:Name='Box' CornerRadius='9' BorderThickness='{TemplateBinding BorderThickness}' BorderBrush='{TemplateBinding BorderBrush}' Background='{TemplateBinding Background}' Padding='{TemplateBinding Padding}'><ContentPresenter HorizontalAlignment='{TemplateBinding HorizontalContentAlignment}' VerticalAlignment='Center'/></Border><ControlTemplate.Triggers><Trigger Property='IsMouseOver' Value='True'><Setter TargetName='Box' Property='BorderBrush' Value='{DynamicResource DshLineHi}'/></Trigger><Trigger Property='IsKeyboardFocused' Value='True'><Setter TargetName='Box' Property='BorderBrush' Value='{DynamicResource DshAccent}'/></Trigger><Trigger Property='IsEnabled' Value='False'><Setter TargetName='Box' Property='Opacity' Value='.42'/></Trigger></ControlTemplate.Triggers></ControlTemplate></Setter.Value></Setter>
            <Setter Property='HorizontalContentAlignment' Value='Center'/>
          </Style>
          <Style TargetType='ComboBox'>
            <Setter Property='Foreground' Value='{DynamicResource DshFg}'/><Setter Property='Background' Value='{DynamicResource DshBg2}'/><Setter Property='BorderBrush' Value='{DynamicResource DshLine}'/><Setter Property='BorderThickness' Value='1'/><Setter Property='FontSize' Value='12'/><Setter Property='MinHeight' Value='30'/><Setter Property='FocusVisualStyle' Value='{x:Null}'/>
            <Setter Property='Template'><Setter.Value><ControlTemplate TargetType='ComboBox'>
              <Border x:Name='Chrome' Background='{TemplateBinding Background}' BorderBrush='{TemplateBinding BorderBrush}' BorderThickness='{TemplateBinding BorderThickness}' CornerRadius='9'><Grid>
                <ToggleButton Focusable='False' ClickMode='Press' IsChecked='{Binding IsDropDownOpen,Mode=TwoWay,RelativeSource={RelativeSource TemplatedParent}}'><ToggleButton.Template><ControlTemplate TargetType='ToggleButton'><Border Background='Transparent'><Path Data='M 0 0 L 3 3 L 6 0' Stroke='{DynamicResource DshDim}' StrokeThickness='1.2' HorizontalAlignment='Right' VerticalAlignment='Center' Margin='0,0,10,0'/></Border></ControlTemplate></ToggleButton.Template></ToggleButton>
                <ContentPresenter x:Name='SelectionText' Content='{TemplateBinding SelectionBoxItem}' ContentTemplate='{TemplateBinding SelectionBoxItemTemplate}' ContentTemplateSelector='{TemplateBinding ItemTemplateSelector}' TextElement.Foreground='{TemplateBinding Foreground}' Margin='9,5,28,5' VerticalAlignment='Center' IsHitTestVisible='False' ClipToBounds='True'/>
                <Popup x:Name='PART_Popup' IsOpen='{TemplateBinding IsDropDownOpen}' Placement='Bottom' AllowsTransparency='True' Focusable='False'><Border Background='{DynamicResource DshSunken}' BorderBrush='{DynamicResource DshLine}' BorderThickness='1' CornerRadius='9' Padding='4' Width='{Binding ActualWidth,RelativeSource={RelativeSource TemplatedParent}}' MaxHeight='{TemplateBinding MaxDropDownHeight}'><ScrollViewer VerticalScrollBarVisibility='Auto' HorizontalScrollBarVisibility='Disabled'><ItemsPresenter/></ScrollViewer></Border></Popup>
              </Grid></Border><ControlTemplate.Triggers><Trigger Property='IsMouseOver' Value='True'><Setter TargetName='Chrome' Property='BorderBrush' Value='{DynamicResource DshLineHi}'/></Trigger></ControlTemplate.Triggers>
            </ControlTemplate></Setter.Value></Setter>
          </Style>
          <Style TargetType='ComboBoxItem'>
            <Setter Property='Background' Value='{DynamicResource DshSunken}'/><Setter Property='Foreground' Value='{DynamicResource DshFg}'/><Setter Property='Padding' Value='9,6'/><Setter Property='HorizontalContentAlignment' Value='Stretch'/><Setter Property='FocusVisualStyle' Value='{x:Null}'/>
            <Setter Property='Template'><Setter.Value><ControlTemplate TargetType='ComboBoxItem'><Border x:Name='ItemChrome' Background='{TemplateBinding Background}' Padding='{TemplateBinding Padding}' CornerRadius='6'><ContentPresenter x:Name='ItemText' TextElement.Foreground='{TemplateBinding Foreground}'/></Border><ControlTemplate.Triggers><Trigger Property='IsHighlighted' Value='True'><Setter Property='Background' Value='{DynamicResource DshHover}'/></Trigger><Trigger Property='IsSelected' Value='True'><Setter Property='Background' Value='{DynamicResource DshSelected}'/><Setter Property='Foreground' Value='White'/></Trigger></ControlTemplate.Triggers></ControlTemplate></Setter.Value></Setter>
          </Style>
          <Style TargetType='TextBox'>
            <Setter Property='Foreground' Value='{DynamicResource DshFg}'/><Setter Property='Background' Value='{DynamicResource DshBg2}'/><Setter Property='BorderBrush' Value='{DynamicResource DshLine}'/><Setter Property='BorderThickness' Value='1'/><Setter Property='Padding' Value='9,5'/><Setter Property='FontSize' Value='12'/><Setter Property='CaretBrush' Value='{DynamicResource DshFg}'/>
            <Setter Property='Template'><Setter.Value><ControlTemplate TargetType='TextBox'><Border BorderThickness='{TemplateBinding BorderThickness}' BorderBrush='{TemplateBinding BorderBrush}' Background='{TemplateBinding Background}' CornerRadius='9'><Grid><ScrollViewer x:Name='PART_ContentHost' Style='{x:Null}' Margin='0'/><TextBlock x:Name='Watermark' Text='{TemplateBinding Tag}' Foreground='{DynamicResource DshFaint}' Margin='{TemplateBinding Padding}' IsHitTestVisible='False' Visibility='Collapsed' TextTrimming='CharacterEllipsis'/></Grid></Border><ControlTemplate.Triggers><Trigger Property='Text' Value=''><Setter TargetName='Watermark' Property='Visibility' Value='Visible'/></Trigger></ControlTemplate.Triggers></ControlTemplate></Setter.Value></Setter>
          </Style>
          <Style x:Key='DshRail' TargetType='RepeatButton'><Setter Property='Template'><Setter.Value><ControlTemplate TargetType='RepeatButton'><Border Height='6' CornerRadius='3' Background='{TemplateBinding Background}'/></ControlTemplate></Setter.Value></Setter></Style>
          <Style TargetType='Slider'><Setter Property='Template'><Setter.Value><ControlTemplate TargetType='Slider'><Grid Height='20'><Track x:Name='PART_Track' Minimum='{TemplateBinding Minimum}' Maximum='{TemplateBinding Maximum}' Value='{TemplateBinding Value}'><Track.DecreaseRepeatButton><RepeatButton Command='{x:Static Slider.DecreaseLarge}' Style='{StaticResource DshRail}' Background='{DynamicResource DshAccent}'/></Track.DecreaseRepeatButton><Track.IncreaseRepeatButton><RepeatButton Command='{x:Static Slider.IncreaseLarge}' Style='{StaticResource DshRail}' Background='{DynamicResource DshLine}'/></Track.IncreaseRepeatButton><Track.Thumb><Thumb Width='14' Height='14'><Thumb.Template><ControlTemplate TargetType='Thumb'><Border CornerRadius='7' Background='White' BorderBrush='{DynamicResource DshAccent}' BorderThickness='2'/></ControlTemplate></Thumb.Template></Thumb></Track.Thumb></Track></Grid></ControlTemplate></Setter.Value></Setter></Style>
          <Style x:Key='DshScrollGrip' TargetType='Thumb'><Setter Property='MinHeight' Value='22'/><Setter Property='Template'><Setter.Value><ControlTemplate TargetType='Thumb'><Border CornerRadius='3' Background='{DynamicResource DshScroll}' Margin='1'/></ControlTemplate></Setter.Value></Setter></Style>
          <Style x:Key='DshScrollBar' TargetType='ScrollBar'><Setter Property='Width' Value='6'/><Setter Property='MinWidth' Value='6'/><Setter Property='Background' Value='Transparent'/><Setter Property='Template'><Setter.Value><ControlTemplate TargetType='ScrollBar'><Track x:Name='PART_Track' Orientation='Vertical' IsDirectionReversed='True' Minimum='{TemplateBinding Minimum}' Maximum='{TemplateBinding Maximum}' ViewportSize='{TemplateBinding ViewportSize}' Value='{Binding Value,Mode=TwoWay,RelativeSource={RelativeSource TemplatedParent}}'><Track.DecreaseRepeatButton><RepeatButton Style='{StaticResource ScrollPageArea}' Command='{x:Static ScrollBar.PageUpCommand}'/></Track.DecreaseRepeatButton><Track.Thumb><Thumb Style='{StaticResource DshScrollGrip}'/></Track.Thumb><Track.IncreaseRepeatButton><RepeatButton Style='{StaticResource ScrollPageArea}' Command='{x:Static ScrollBar.PageDownCommand}'/></Track.IncreaseRepeatButton></Track></ControlTemplate></Setter.Value></Setter></Style>
          <Style TargetType='ScrollBar' BasedOn='{StaticResource DshScrollBar}'/>
          <Style TargetType='ScrollViewer'><Setter Property='Background' Value='Transparent'/><Setter Property='Template'><Setter.Value><ControlTemplate TargetType='ScrollViewer'><Grid Background='{TemplateBinding Background}'><Grid.ColumnDefinitions><ColumnDefinition Width='*'/><ColumnDefinition Width='Auto'/></Grid.ColumnDefinitions><ScrollContentPresenter x:Name='PART_ScrollContentPresenter' Content='{TemplateBinding Content}' ContentTemplate='{TemplateBinding ContentTemplate}' Margin='{TemplateBinding Padding}' CanContentScroll='{TemplateBinding CanContentScroll}'/><ScrollBar x:Name='PART_VerticalScrollBar' Grid.Column='1' Style='{StaticResource DshScrollBar}' Orientation='Vertical' Visibility='{TemplateBinding ComputedVerticalScrollBarVisibility}' Maximum='{TemplateBinding ScrollableHeight}' ViewportSize='{TemplateBinding ViewportHeight}' Value='{Binding VerticalOffset,Mode=OneWay,RelativeSource={RelativeSource TemplatedParent}}'/></Grid></ControlTemplate></Setter.Value></Setter></Style>
        </ResourceDictionary>";

        void InitializeDshTheme(){ApplyDshPalette(false);Resources.MergedDictionaries.Add((ResourceDictionary)XamlReader.Parse(DshThemeMarkup));}
        void ApplyDshPalette(bool mori){
            string theme=mori?"mori":"artclaw";if(activeTheme==theme)return;activeTheme=theme;
            string[,] colors=mori?new string[,]{{"Bg","#000000"},{"Bg2","#0B0B0D"},{"Sunken","#060607"},{"Line","#232326"},{"LineHi","#333338"},{"Fg","#F2F2F5"},{"Dim","#9B9BA6"},{"Faint","#6C6C78"},{"Accent","#8B5CF6"},{"Hover","#101013"},{"Selected","#2B1D46"},{"Scroll","#424248"}}:new string[,]{{"Bg","#0A1022"},{"Bg2","#111A30"},{"Sunken","#0B1226"},{"Line","#222E4D"},{"LineHi","#2C3B61"},{"Fg","#E8EEFB"},{"Dim","#8794B5"},{"Faint","#7F8BAF"},{"Accent","#4C7DFF"},{"Hover","#16203A"},{"Selected","#21375F"},{"Scroll","#455375"}};
            for(int i=0;i<colors.GetLength(0);i++)Resources["Dsh"+colors[i,0]]=Brush(colors[i,1]);
        }
        void BindBrush(FrameworkElement element,DependencyProperty property,string key){element.SetResourceReference(property,"Dsh"+key);}
        TextBlock DshText(string value,double size,string color){var text=new TextBlock {Text=value,FontSize=size,TextWrapping=TextWrapping.Wrap,VerticalAlignment=VerticalAlignment.Center};BindBrush(text,TextBlock.ForegroundProperty,color);return text;}
        StackPanel DshField(StackPanel parent,string label){var field=new StackPanel {Margin=new Thickness(0,0,0,11),Tag=label};if(!String.IsNullOrEmpty(label)){var title=DshText(label,10.5,"Faint");title.Margin=new Thickness(0,0,0,7);field.Children.Add(title);}parent.Children.Add(field);return field;}
        Border Segments(string field,string[] values,string[] labels){var grid=Choices(field,values,labels,values.Length,false);grid.Margin=new Thickness(0);foreach(var button in groups[field]){button.Margin=new Thickness(2,0,2,0);button.MinHeight=26;button.Height=26;button.BorderThickness=new Thickness(0);button.Padding=new Thickness(0);}var border=new Border {CornerRadius=new CornerRadius(10),Padding=new Thickness(1,3,1,3),BorderThickness=new Thickness(1),Child=grid};BindBrush(border,Border.BackgroundProperty,"Sunken");BindBrush(border,Border.BorderBrushProperty,"Line");return border;}

        void BuildDshPanel(){
            panelFrame=new Border {CornerRadius=new CornerRadius(14),BorderThickness=new Thickness(1),Padding=new Thickness(13,13,7,11)};BindBrush(panelFrame,Border.BackgroundProperty,"Bg");BindBrush(panelFrame,Border.BorderBrushProperty,"Line");
            panelStack=new StackPanel {Margin=new Thickness(0,0,6,0)};panelLayers=new Grid {ClipToBounds=true};var scroll=new ScrollViewer {Content=panelStack,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,HorizontalScrollBarVisibility=ScrollBarVisibility.Disabled};panelLayers.Children.Add(scroll);panelFrame.Child=panelLayers;panel.Content=panelFrame;
            var heading=new DockPanel {Margin=new Thickness(0,0,0,11)};var close=Action("×","收起生图参数",delegate {ClosePanel();});close.Background=Brushes.Transparent;close.BorderThickness=new Thickness(0);close.Width=20;close.Height=20;close.Padding=new Thickness(0);DockPanel.SetDock(close,Dock.Right);heading.Children.Add(close);panelTitle=DshText("artclaw 生图参数",12.5,"Fg");panelTitle.FontWeight=FontWeights.SemiBold;heading.Children.Add(panelTitle);panelStack.Children.Add(heading);
            BuildHookTrustNotice(panelStack);
            BuildProviderControls(panelStack);
            var policy=DshField(panelStack,"生图模式");policy.Children.Add(Segments("policy",new string[]{"off","auto","manual"},new string[]{"关闭","自动","手动"}));description=DshText("",10.5,"Dim");description.Margin=new Thickness(2,6,2,0);policy.Children.Add(description);
            BuildStylePicker(panelStack);
            var model=DshField(panelStack,"模型");modelPicker=new ComboBox {MaxDropDownHeight=186};modelPicker.SelectionChanged+=async delegate {if(!rendering&&modelPicker.SelectedItem!=null)await Patch("model",((ComboBoxItem)modelPicker.SelectedItem).Tag);};model.Children.Add(modelPicker);
            var ratios=DshField(panelStack,"宽高比");string[] values={"auto","1:1","3:2","2:3","4:3","3:4","5:4","4:5","16:9","9:16","2:1","1:2","21:9","9:21","3:1","1:3"};ratioGrid=Choices("ratio",values,values,4,true);ratioGrid.Margin=new Thickness(-3, -3, -3, -3);foreach(var button in groups["ratio"]){button.Height=46;button.MinHeight=46;button.Padding=new Thickness(0);button.Margin=new Thickness(3);}ratios.Children.Add(ratioGrid);
            BuildProviderResolution(panelStack);BuildProviderChannel(panelStack);
            var count=DshField(panelStack,"每批张数");var countGrid=Choices("count",new string[]{"1","2","3","4"},new string[]{"1","2","3","4"},4,false);countGrid.Margin=new Thickness(-3,0,-3,0);foreach(var button in groups["count"]){button.Margin=new Thickness(3,0,3,0);button.Height=32;}count.Children.Add(countGrid);
            var summary=new DockPanel {Margin=new Thickness(0,0,0,11)};var sumLabel=DshText("当前参数",10.5,"Faint");summary.Children.Add(sumLabel);parameterSummary=DshText("",11,"Dim");parameterSummary.HorizontalAlignment=HorizontalAlignment.Right;summary.Children.Add(parameterSummary);panelStack.Children.Add(summary);
            var costRow=new DockPanel {Margin=new Thickness(0,0,0,11)};cost=DshText("预计消耗 —",12,"Fg");costRow.Children.Add(cost);adoptBudget=Action("设为上限","将预计消耗设为本轮上限",async delegate {await Patch("maxEstimatedCost",Estimate());});DockPanel.SetDock(adoptBudget,Dock.Right);costRow.Children.Add(adoptBudget);panelStack.Children.Add(costRow);
            var budgetField=DshField(panelStack,"本轮预算上限（积分）");budget=new TextBox {Height=30};budget.LostKeyboardFocus+=async delegate {await SaveBudget();};budget.KeyDown+=async delegate(object sender,System.Windows.Input.KeyEventArgs args){if(args.Key==System.Windows.Input.Key.Enter)await SaveBudget();};budgetField.Children.Add(budget);
            BuildSaveDirectory(panelStack);
            balance=DshText("",10.5,"Faint");balance.Margin=new Thickness(0,0,0,8);panelStack.Children.Add(balance);
            error=DshText("",11,"Fg");error.Foreground=Brush("#FF8F8F");error.Visibility=Visibility.Collapsed;panelStack.Children.Add(error);
            BuildUpdateControls(panelStack);
        }
        void BuildSaveDirectory(StackPanel root){var field=DshField(root,"下载目录");var row=new DockPanel();var browse=Action("▱","选择下载目录",delegate {using(var dialog=new System.Windows.Forms.FolderBrowserDialog()){dialog.Description="选择图片保存目录";dialog.SelectedPath=Value.Text(state,"saveDir");if(dialog.ShowDialog()==System.Windows.Forms.DialogResult.OK)Dispatcher.BeginInvoke(new System.Action(async delegate {await Patch("saveDir",dialog.SelectedPath);}));}});browse.Width=28;browse.Height=28;browse.Padding=new Thickness(0);browse.Margin=new Thickness(6,0,0,0);DockPanel.SetDock(browse,Dock.Right);row.Children.Add(browse);originalDirectory=new TextBox {Height=28,Tag="自动：本任务工作区优先"};originalDirectory.LostKeyboardFocus+=async delegate {if(!rendering&&originalDirectory.Text!=Value.Text(state,"saveDir"))await Patch("saveDir",originalDirectory.Text);};row.Children.Add(originalDirectory);field.Children.Add(row);}
        void ShowToolSheet(){
            if(toolSheet!=null){CloseToolSheet();return;}
            SetStyleListOpen(false);
            toolView=new MoriToolWindow(Mori,state,api);
            toolSheet=toolView.AsSheet(CloseToolSheet);
            panelLayers.Children[0].Visibility=Visibility.Hidden;
            panelLayers.Children.Add(toolSheet);
        }

        void CloseToolSheet(){
            if(toolSheet==null)return;
            panelLayers.Children.Remove(toolSheet);
            toolSheet=null;
            toolView=null;
            panelLayers.Children[0].Visibility=Visibility.Visible;
        }

        void BuildStylePicker(StackPanel root){
            styleSection=DshField(root,"审美风格");
            stylePicker=Action("不指定（平台默认观感）","选择一个审美风格",async delegate {
                SetStyleListOpen(!styleOpen);
                if(styleOpen){
                    RenderStyleRows();
                    styleSearch.Focus();
                    if(!testMode)await LoadStyles(false);
                }
            });
            stylePicker.Height=30;
            stylePicker.HorizontalContentAlignment=HorizontalAlignment.Stretch;
            var header=new DockPanel();
            var chevron=DshText("⌄",12,"Dim");
            DockPanel.SetDock(chevron,Dock.Right);
            header.Children.Add(chevron);
            stylePickerLabel=DshText("不指定（平台默认观感）",12,"Fg");
            stylePickerLabel.TextWrapping=TextWrapping.NoWrap;
            stylePickerLabel.TextTrimming=TextTrimming.CharacterEllipsis;
            header.Children.Add(stylePickerLabel);
            stylePicker.Content=header;
            styleSection.Children.Add(stylePicker);
            var list=new StackPanel();
            styleSearch=new TextBox {Tag="搜索风格名称或描述",Margin=new Thickness(0,0,0,3)};
            styleSearch.TextChanged+=delegate {RenderStyleRows();};
            list.Children.Add(styleSearch);
            styleRows=new StackPanel();
            list.Children.Add(new ScrollViewer {Content=styleRows,MaxHeight=186,VerticalScrollBarVisibility=ScrollBarVisibility.Auto});
            styleListFrame=new Border {Child=list,Padding=new Thickness(4),CornerRadius=new CornerRadius(9),BorderThickness=new Thickness(1),Margin=new Thickness(0,4,0,0),Visibility=Visibility.Collapsed};
            BindBrush(styleListFrame,Border.BackgroundProperty,"Sunken");
            BindBrush(styleListFrame,Border.BorderBrushProperty,"Line");
            styleSection.Children.Add(styleListFrame);
            panelLayers.AddHandler(ScrollViewer.ScrollChangedEvent,new ScrollChangedEventHandler(delegate(object sender,ScrollChangedEventArgs args){
                if(args.VerticalChange!=0||args.HorizontalChange!=0)HideStylePreview();
            }));
            panel.IsVisibleChanged+=delegate {if(!panel.IsVisible)SetStyleListOpen(false);};
        }

        void SetStyleListOpen(bool open){
            styleOpen=open;
            styleListFrame.Visibility=open?Visibility.Visible:Visibility.Collapsed;
            if(!open)HideStylePreview();
        }

        async Task LoadStyles(bool fresh){
            if(loadingStyles||(!fresh&&(DateTime.UtcNow-lastStyleLoad).TotalMinutes<5))return;
            loadingStyles=true;
            try{
                var result=await Mori(new {action="styles",fresh=fresh});
                libraryStyles.Clear();
                foreach(var row in Value.List(result,"styles"))libraryStyles.Add(Value.Map(row));
                lastStyleLoad=DateTime.UtcNow;
                stylesError="";
            }catch(Exception cause){stylesError=cause.Message;}
            finally{loadingStyles=false;styleRevision++;RenderStyles();}
        }

        string SelectedStyle(){
            var ids=Value.List(state,"libraryStyleIds");
            return ids.Count==0?"":Convert.ToString(ids[0]);
        }

        void RenderStyles(){
            if(stylePicker==null)return;
            string id=SelectedStyle();
            var match=libraryStyles.Find(row=>Value.Text(row,"id")==id);
            stylePickerLabel.Text=id==""?"不指定（平台默认观感）":match==null?id.Substring(0,Math.Min(8,id.Length)):Value.Text(match,"name");
            stylePicker.IsEnabled=Value.Text(state,"policy")!="auto";
            styleSection.Opacity=stylePicker.IsEnabled?1:.42;
            if(!stylePicker.IsEnabled||Value.Text(state,"platform")!="mori")SetStyleListOpen(false);
            if(styleOpen)RenderStyleRows();
        }

        void RenderStyleRows(){
            string query=styleSearch.Text.Trim();
            if(renderedStyleRevision!=styleRevision||renderedStyleQuery!=query){
                HideStylePreview();
                renderedStyleRevision=styleRevision;
                renderedStyleQuery=query;
                styleRows.Children.Clear();
                styleChoices.Clear();
                AddStyleChoice("","不指定（平台默认观感）","");
                foreach(var style in libraryStyles){
                    string id=Value.Text(style,"id"),name=Value.Text(style,"name"),description=Value.Text(style,"description");
                    if(id!=""&&(name+" "+description).IndexOf(query,StringComparison.OrdinalIgnoreCase)>=0)AddStyleChoice(id,name,description);
                }
                if(styleChoices.Count==1)styleRows.Children.Add(DshText(stylesError!=""?stylesError:query==""?"暂无可用风格":"没有匹配的风格",10.5,"Dim"));
            }
            string selected=SelectedStyle();
            foreach(var choice in styleChoices){
                bool picked=choice.Value==selected;
                choice.Key.Content=(picked?"✓  ":"    ")+(string)choice.Key.Tag;
                choice.Key.Background=picked?(Brush)FindResource("DshSelected"):Brushes.Transparent;
            }
        }

        void AddStyleChoice(string id,string name,string description){
            var button=Action(name,"选择 "+name,async delegate {
                SetStyleListOpen(false);
                stylePicker.Focus();
                await Patch("libraryStyleIds",id==""?new string[0]:new string[]{id});
            });
            button.Tag=name;
            button.HorizontalContentAlignment=HorizontalAlignment.Left;
            button.Margin=new Thickness(0,1,0,0);
            button.BorderThickness=new Thickness(0);
            button.Padding=new Thickness(8,6,8,6);
            if(id!=""){
                button.MouseEnter+=async delegate {await PreviewStyle(button,id,description);};
                button.MouseLeave+=delegate {if(stylePreviewAnchor==button)HideStylePreview();};
                button.Unloaded+=delegate {if(stylePreviewAnchor==button)HideStylePreview();};
            }
            styleRows.Children.Add(button);
            styleChoices[button]=id;
        }

        void HideStylePreview(){
            styleHoverRevision++;
            stylePreviewAnchor=null;
            if(stylePreviewCard!=null)stylePreviewCard.Visibility=Visibility.Collapsed;
        }

        async Task PreviewStyle(Button button,string id,string description){
            HideStylePreview();
            stylePreviewAnchor=button;
            int request=styleHoverRevision;
            try{
                await Task.Delay(150);
                if(!CanShowStylePreview(button,request))return;
                BitmapImage bitmap;
                if(!stylePreviews.TryGetValue(id,out bitmap)){
                    var result=await Mori(new {action="style-preview",styleId=id});
                    if(!Value.Boolean(result,"available"))return;
                    bitmap=DecodePreview(Value.Text(result,"data"));
                    if(stylePreviews.Count>=32)stylePreviews.Clear();
                    stylePreviews[id]=bitmap;
                }
                if(!CanShowStylePreview(button,request))return;
                if(stylePreviewCard==null){
                    stylePreviewImage=new Image {Height=126,Stretch=Stretch.Uniform};
                    stylePreviewDescription=DshText("",10.5,"Dim");
                    stylePreviewDescription.MaxHeight=43;
                    stylePreviewDescription.TextTrimming=TextTrimming.CharacterEllipsis;
                    stylePreviewDescription.Margin=new Thickness(0,5,0,0);
                    var content=new StackPanel();
                    content.Children.Add(stylePreviewImage);
                    content.Children.Add(stylePreviewDescription);
                    stylePreviewCard=new Border {Child=content,Width=166,Padding=new Thickness(6),BorderThickness=new Thickness(1),CornerRadius=new CornerRadius(8),IsHitTestVisible=false,HorizontalAlignment=HorizontalAlignment.Right,VerticalAlignment=VerticalAlignment.Top,Visibility=Visibility.Collapsed};
                    BindBrush(stylePreviewCard,Border.BackgroundProperty,"Bg2");
                    BindBrush(stylePreviewCard,Border.BorderBrushProperty,"LineHi");
                    Panel.SetZIndex(stylePreviewCard,1);
                    panelLayers.Children.Add(stylePreviewCard);
                }
                stylePreviewImage.Source=bitmap;
                stylePreviewDescription.Text=description;
                stylePreviewDescription.Visibility=description==""?Visibility.Collapsed:Visibility.Visible;
                double rowTop=button.TranslatePoint(new Point(0,0),panelLayers).Y;
                double top=rowTop>=188?rowTop-188:rowTop+button.ActualHeight+4;
                stylePreviewCard.Margin=new Thickness(0,Math.Max(0,Math.Min(top,panelLayers.ActualHeight-188)),8,0);
                stylePreviewCard.Visibility=Visibility.Visible;
            }catch(Exception){ }
        }

        bool CanShowStylePreview(Button button,int request){
            return request==styleHoverRevision&&styleOpen&&toolSheet==null&&panel.IsVisible&&button.IsLoaded&&button.IsVisible&&button.IsMouseOver;
        }

        internal static BitmapImage DecodePreview(string data){
            using(var stream=new MemoryStream(Convert.FromBase64String(data))){
                var bitmap=new BitmapImage();
                bitmap.BeginInit();
                bitmap.CacheOption=BitmapCacheOption.OnLoad;
                bitmap.DecodePixelWidth=336;
                bitmap.StreamSource=stream;
                bitmap.EndInit();
                bitmap.Freeze();
                return bitmap;
            }
        }

        void RenderDsh(){
            bool mori=Value.Text(state,"platform")=="mori";ApplyDshPalette(mori);panelTitle.Text=(mori?"mori":"artclaw")+" 生图参数";providerHint.Text=mori?"画布协作 + 智能工具，按点数计费":"低价慢速 + 官方快速双通道，按积分计费";
            description.Text=Value.Text(state,"policy")=="manual"?"严格按下面的参数，像要图的内容直接生":Value.Text(state,"policy")=="auto"?"由 Codex 判断何时出图与参数，预算是硬上限":"关闭生图介入，参数仍保留";
            string[] order=mori?new string[]{"1:1","3:2","4:3","5:4","16:9","21:9","2:3","3:4","4:5","9:16","2:1","1:2","9:21"}:new string[]{"auto","1:1","3:2","2:3","4:3","3:4","5:4","4:5","16:9","9:16","2:1","1:2","21:9","9:21","3:1","1:3"};ratioGrid.Children.Clear();foreach(string id in order){var button=groups["ratio"].Find(item=>Convert.ToString(item.Tag)==id);button.Visibility=Visibility.Visible;ratioGrid.Children.Add(button);}
            foreach(var group in groups)foreach(var button in group.Value){bool selected=Value.Text(state,group.Key)==Convert.ToString(button.Tag),segment=group.Key=="platform"||group.Key=="policy";button.Background=selected?(Brush)new LinearGradientBrush(mori?Color.FromArgb(87,139,92,246):Color.FromArgb(87,76,125,255),mori?Color.FromArgb(41,139,92,246):Color.FromArgb(41,76,125,255),90):(segment?Brushes.Transparent:(Brush)FindResource("DshBg2"));button.BorderBrush=selected?(Brush)FindResource("DshAccent"):(segment?Brushes.Transparent:(Brush)FindResource("DshLine"));button.BorderThickness=new Thickness(selected&&group.Key=="ratio"?2:segment&&!selected?0:1);button.Foreground=selected?Brushes.White:(Brush)FindResource("DshDim");button.FontWeight=selected?FontWeights.SemiBold:FontWeights.Normal;button.Effect=selected?new DropShadowEffect {Color=mori?Color.FromRgb(139,92,246):Color.FromRgb(76,125,255),BlurRadius=group.Key=="ratio"?12:8,ShadowDepth=0,Opacity=.2}:null;if(group.Key=="count")button.Content=Convert.ToString(button.Tag)+(mori?"张":"");}
            parameterSummary.Text=Value.Text(state,"resolution").ToUpperInvariant()+" · "+Value.Text(state,"ratio")+" · "+Value.Text(state,"count")+"张";RenderStyles();
            modelPicker.Opacity=Value.Text(state,"policy")=="auto"?.42:1;cost.Foreground=Estimate()>Value.Number(state,"maxEstimatedCost",200)?Brush("#FF8F8F"):(Brush)FindResource("DshFg");balance.SetResourceReference(TextBlock.ForegroundProperty,"DshFaint");
        }
        void VerifyDshLayout(){
            var order=new List<string>();foreach(FrameworkElement child in panelStack.Children)if(child.Tag is string)order.Add((string)child.Tag);
            if(order.IndexOf("画布")>=order.IndexOf("生图模式")||order.IndexOf("审美风格")<=order.IndexOf("生图模式")||order.IndexOf("审美风格")>=order.IndexOf("模型"))throw new Exception("控件上下关系未对齐 DSH");
            if(panelStack.Children.IndexOf(smartEntry)>=panelStack.Children.IndexOf((UIElement)description.Parent))throw new Exception("智能工具入口应在生图模式上方");
            if(canvasSection.Children.IndexOf(canvasName)>=canvasSection.Children.IndexOf((UIElement)canvasPicker.Parent)||canvasSection.Children.IndexOf(canvasStatus)<=canvasSection.Children.IndexOf((UIElement)canvasPicker.Parent))throw new Exception("画布名、选择行和状态上下顺序错误");
            ShowToolSheet();if(panelLayers.Children.Count!=2)throw new Exception("智能工具没有覆盖在当前面板内");ShowToolSheet();if(panelLayers.Children.Count!=1)throw new Exception("关闭工具后没有恢复参数面板");
            if(((SolidColorBrush)FindResource("DshBg")).Color!=Colors.Black)throw new Exception("Mori 应使用 DSH 黑紫色主题");
            if(moriNotice.Text.Contains("已验证"))throw new Exception("界面不能显示已验证文案");
            VerifyStyleList();
            providerAvailable=true;moriNotice.Text="";moriNotice.Visibility=Visibility.Collapsed;
            state["canvasId"]="fixture-canvas";canvasNames["fixture-canvas"]="C";canvasLabels["fixture-canvas"]="C · 34 分钟前改过";Render();
        }

        void VerifyStyleList(){
            var before=Value.List(state,"libraryStyleIds");
            state["libraryStyleIds"]=new[]{"fixture-style-a"};
            libraryStyles.Clear();
            libraryStyles.Add(new Dictionary<string,object>{{"id","fixture-style-a"},{"name","白色产品渲染"}});
            libraryStyles.Add(new Dictionary<string,object>{{"id","fixture-style-b"},{"name","暖光家居渲染"}});
            styleRevision++;
            SetStyleListOpen(true);
            RenderStyles();
            var second=(Button)styleRows.Children[2];
            RenderStyles();
            if(stylePickerLabel.Text!="白色产品渲染"||!second.IsEnabled||!Object.ReferenceEquals(second,styleRows.Children[2]))
                throw new Exception("风格列表必须允许替换单选项并保留悬停控件");
            state["libraryStyleIds"]=new[]{"fixture-style-b"};
            RenderStyles();
            if(stylePickerLabel.Text!="暖光家居渲染"||!Convert.ToString(second.Content).StartsWith("✓"))
                throw new Exception("单选替换后应只显示新风格");
            SetStyleListOpen(false);
            state["libraryStyleIds"]=before.ToArray();
            RenderStyles();
        }
    }
}
