using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace ArtClawFloating {
    sealed partial class MoriToolWindow {
        readonly List<Dictionary<string,object>> assets=new List<Dictionary<string,object>>();
        readonly Dictionary<string,BitmapImage> assetPreviews=new Dictionary<string,BitmapImage>();
        Border assetPreview;
        Image assetImage;
        Button assetAnchor;
        int assetHoverRevision;
        bool assetsLoaded;
        Task assetLoad;

        void TrackCondition(Dictionary<string,object> condition){
            string field=Value.Text(condition,"fieldId");
            if(field!="")conditionInputs.Add(field);
            foreach(string group in new[]{"all","any"})
                foreach(var child in Value.List(condition,group))TrackCondition(Value.Map(child));
        }

        void EditValue(string id,object value){
            if(Object.Equals(Value.Get(values,id),value))return;
            values[id]=value;
            InvalidatePreparation();
            if(conditionInputs.Contains(id))RefreshConditions();
        }

        async void RefreshConditions(){
            int revision=++conditionRevision,view=navigation;
            await Task.Delay(90);
            if(revision!=conditionRevision||view!=navigation)return;
            try{
                var response=await call(new {action="form",tool,values=new Dictionary<string,object>(values)});
                if(revision==conditionRevision&&view==navigation)ApplyConditions(Value.List(response,"fields"));
            }catch(Exception cause){if(view==navigation&&revision==conditionRevision)SetNotice(cause.Message,true);}
        }

        void ApplyConditions(List<object> fields){
            foreach(var raw in fields){
                var field=Value.Map(raw);
                string id=Value.Text(field,"id");
                StackPanel row;
                if(!fieldRows.TryGetValue(id,out row))continue;
                row.IsEnabled=!Value.Boolean(field,"disabled");
                row.Visibility=Value.Boolean(field,"visible")?Visibility.Visible:Visibility.Collapsed;
                fieldLabels[id].Text=FieldName(field)+(Value.Boolean(field,"required")?" *":"");
            }
        }

        static string FieldName(Dictionary<string,object> field){
            foreach(string key in new[]{"label","name","id"}){
                string name=Value.Text(field,key);
                if(name!="")return name;
            }
            return "";
        }

        void AddField(Dictionary<string,object> field){
            string id=Value.Text(field,"id");
            var row=new StackPanel {Margin=new Thickness(0,8,0,3)};
            var label=TextOf(FieldName(field),"Fg");
            label.Margin=new Thickness(0,0,0,4);
            row.Children.Add(label);
            string description=Value.Text(field,"description");
            if(description!=""){
                var hint=TextOf(description,"Dim",10.5);
                hint.Margin=new Thickness(0,0,0,4);
                row.Children.Add(hint);
            }
            var slot=new ContentControl {HorizontalContentAlignment=HorizontalAlignment.Stretch};
            Action render=delegate {
                var editor=BuildEditor(field,Value.Get(values,id),value=>EditValue(id,value));
                slot.Content=editor;
                editors[id]=editor;
            };
            render();
            row.Children.Add(slot);
            var presets=new WrapPanel();
            foreach(var raw in Value.List(field,"presets")){
                var preset=Value.Map(raw);
                string title=Value.Text(preset,"label");
                object value=Value.Get(preset,"values")??Value.Get(preset,"value");
                if(title==""||value==null)continue;
                AddChip(presets,title,delegate {EditValue(id,value);render();});
            }
            if(presets.Children.Count>0)row.Children.Add(presets);
            form.Children.Add(row);
            fieldRows[id]=row;
            fieldLabels[id]=label;
        }

        FrameworkElement BuildEditor(Dictionary<string,object> field,object current,Action<object> change){
            string type=Value.Text(field,"type");
            var options=Value.List(field,"options");
            switch(type){
                case "image":return BuildImageSlot(field,change);
                case "checkbox":
                case "boolean":return Toggle(current is bool&&(bool)current,change);
                case "multiselect":return MultiChoice(options,ItemsOf(current),Value.Number(field,"maxSelected",options.Count),change);
                case "range":return RangeEditor(Value.Number(field,"min",0),Value.Number(field,"max",10),Value.Number(field,"step",1),current,change);
                case "color":return ColorEditor(Convert.ToString(current),change);
            }
            if(options.Count>0)return Choice(options,current,change);
            if(type=="json"||type=="textarea"){
                var map=current as Dictionary<string,object>;
                bool serialized=current is string;
                if(serialized&&((string)current).TrimStart().StartsWith("{")){
                    try{map=json.DeserializeObject((string)current) as Dictionary<string,object>;}catch(ArgumentException){}catch(InvalidOperationException){}
                }
                if(map!=null)return ObjectEditor(map,value=>change(serialized?(object)json.Serialize(value):value),0);
            }
            return Input(current,Value.Text(field,"placeholder"),type=="textarea"||type=="json",value=>{
                double number;
                if(type=="number"&&Double.TryParse(value,NumberStyles.Float,CultureInfo.InvariantCulture,out number)){change(number);return;}
                if(type=="json")try{change(json.DeserializeObject(value));return;}catch(ArgumentException){}catch(InvalidOperationException){}
                change(value);
            });
        }

        TextBox Input(object current,string placeholder,bool multiline,Action<string> change){
            var box=new TextBox {
                Text=current==null?"":current is string? (string)current:current is System.Collections.IEnumerable?json.Serialize(current):Convert.ToString(current,CultureInfo.InvariantCulture),
                Tag=placeholder,
                AcceptsReturn=multiline,
                TextWrapping=multiline?TextWrapping.Wrap:TextWrapping.NoWrap,
                MinHeight=multiline?56:28,
                MaxHeight=158,
                VerticalScrollBarVisibility=ScrollBarVisibility.Auto
            };
            box.TextChanged+=delegate {change(box.Text);};
            return box;
        }

        FrameworkElement Toggle(bool value,Action<object> change){
            var button=ButtonOf(value?"开":"关","切换开关",delegate(object sender,RoutedEventArgs args){
                value=!value;
                ((Button)sender).Content=value?"开":"关";
                PaintChip((Button)sender,value);
                change(value);
            });
            button.HorizontalAlignment=HorizontalAlignment.Left;
            button.MinWidth=50;
            PaintChip(button,value);
            return button;
        }

        FrameworkElement RangeEditor(double min,double max,double step,object current,Action<object> change){
            double value;
            if(!Double.TryParse(Convert.ToString(current,CultureInfo.InvariantCulture),NumberStyles.Float,CultureInfo.InvariantCulture,out value)||Double.IsNaN(value)||Double.IsInfinity(value))value=min;
            var stack=new StackPanel();
            var number=TextOf(value.ToString(CultureInfo.InvariantCulture),"Fg",10.5);
            number.HorizontalAlignment=HorizontalAlignment.Right;
            stack.Children.Add(number);
            var slider=new Slider {Minimum=min,Maximum=Math.Max(min,max),TickFrequency=step>0?step:1,IsSnapToTickEnabled=true,Value=value,Margin=new Thickness(2,3,2,3)};
            slider.ValueChanged+=delegate {number.Text=slider.Value.ToString(CultureInfo.InvariantCulture);change(slider.Value);};
            stack.Children.Add(slider);
            return stack;
        }

        static object OptionValue(object option){return Value.Get(Value.Map(option),"value")??option;}
        static string OptionLabel(object option){
            string label=Value.Text(Value.Map(option),"label");
            return label==""?Convert.ToString(OptionValue(option),CultureInfo.InvariantCulture):label;
        }

        FrameworkElement Choice(List<object> options,object current,Action<object> change){
            var box=new ComboBox {MaxDropDownHeight=190};
            foreach(var option in options){
                object value=OptionValue(option);
                var item=new ComboBoxItem {Content=OptionLabel(option),Tag=value,IsEnabled=!Value.Boolean(Value.Map(option),"disabled")};
                box.Items.Add(item);
                if(json.Serialize(value)==json.Serialize(current))box.SelectedItem=item;
            }
            if(box.SelectedItem==null&&current!=null&&Convert.ToString(current)!=""){
                var existing=new ComboBoxItem {Content=Convert.ToString(current),Tag=current};
                box.Items.Insert(0,existing);
                box.SelectedItem=existing;
            }
            box.SelectionChanged+=delegate {
                var item=box.SelectedItem as ComboBoxItem;
                if(item!=null)change(item.Tag);
            };
            return box;
        }

        static List<object> ItemsOf(object value){
            if(value==null||value is string||value is System.Collections.IDictionary)return new List<object>();
            return Value.List(new Dictionary<string,object>{{"items",value}},"items");
        }

        FrameworkElement MultiChoice(List<object> options,List<object> selected,double max,Action<object> change){
            var chips=new WrapPanel();
            foreach(var option in options){
                var value=OptionValue(option);
                var button=AddChip(chips,OptionLabel(option),delegate(object sender,RoutedEventArgs args){
                    if(!selected.Remove(value)){
                        if(selected.Count>=max){
                            SetNotice("最多选 "+max.ToString(CultureInfo.InvariantCulture)+" 项。",true);
                            return;
                        }
                        selected.Add(value);
                    }
                    PaintChip((Button)sender,selected.Contains(value));
                    change(selected.ToArray());
                });
                button.IsEnabled=!Value.Boolean(Value.Map(option),"disabled");
                PaintChip(button,selected.Contains(value));
            }
            return chips;
        }

        Button AddChip(WrapPanel panel,string text,RoutedEventHandler click){
            var button=ButtonOf(text,text,click);
            button.Margin=new Thickness(0,0,4,4);
            panel.Children.Add(button);
            return button;
        }

        static void PaintChip(Button button,bool selected){
            button.SetResourceReference(Control.BackgroundProperty,selected?"DshSelected":"DshBg2");
            button.SetResourceReference(Control.BorderBrushProperty,selected?"DshAccent":"DshLine");
        }

        FrameworkElement ColorEditor(string value,Action<object> change){
            var row=new DockPanel();
            var swatch=ButtonOf("选色","选择颜色",delegate {
                using(var dialog=new System.Windows.Forms.ColorDialog()){
                    try{dialog.Color=System.Drawing.ColorTranslator.FromHtml(value);}catch(ArgumentException){}
                    if(RunNativeDialog(()=>dialog.ShowDialog())==System.Windows.Forms.DialogResult.OK){
                        value=String.Format("#{0:X2}{1:X2}{2:X2}",dialog.Color.R,dialog.Color.G,dialog.Color.B);
                        ((TextBox)row.Children[1]).Text=value;
                    }
                }
            });
            DockPanel.SetDock(swatch,Dock.Right);
            row.Children.Add(swatch);
            row.Children.Add(Input(value,"#000000",false,text=>{value=text;change(text);}));
            return row;
        }

        static readonly Dictionary<string,string> ConfigLabels=new Dictionary<string,string>{
            {"category","产品品类"},{"material","材质与表面工艺"},{"structure","盒型与开启"},{"accessories","开箱配件"},
            {"style","视觉风格"},{"placement","构图方式"},{"aspect","构图比例"},{"model","出图模型"},{"notes","补充要求"},
            {"philosophy","融合逻辑"},{"engineering","制造与工程约束"},{"base","基准形态"},{"form","曲面形态"},
            {"details","功能构件"},{"kind","基准图类型"},{"strength","权重"},{"tags","特征词"},{"lighting","摄影棚布光"},
            {"features","特征词"},{"action","视角操作"},{"keyword","镜头关键词"},{"preserveSubject","保留主体"},
            {"preset","样机类型"},{"finish","表面工艺"},{"surface","贴合表面"},{"fit","适配方式"},{"scale","尺寸比例"},
            {"customPrompt","自定义场景"},{"options","设计选项"},{"targetSource","目标图来源"},{"region","定位区域"},
            {"generationDirection","生成方向"},{"aspectRatio","构图比例"},{"overallStyle","整体风格"},
            {"lightingTheme","布光主题"},{"backgroundScene","背景场景"},{"additionalPrompt","补充要求"}
        };

        static readonly Dictionary<string,string> ConfigOptions=new Dictionary<string,string>{
            {"category","paper_box|纸盒;tin_box|金属罐;plastic_box|塑料盒;pouch|纸袋;fabric_box|布盒"},
            {"material","recycled_kraft|环保牛皮纸;rigid_coated|极简硬纸板;foil_stamped|烫金银特种纸;soft_touch|纯黑触感纸"},
            {"structure","drawer|抽拉式;magnetic_flip|磁吸翻盖;lid_base|天地盖;folding|折叠式"},
            {"accessories","manual|折页说明书;charging_cable|编织快充线;charger|快充插头;eva_tray|高密内托;pouch|收纳布袋;tools|硅胶套或工具"},
            {"style","cyber_tech|前沿科技;nordic_minimal|北欧极简;organic|自然环保;Minimalist|极简主义;Industrial|工业风格;Cyberpunk|赛博朋克;Retro|复古怀旧;Organic|有机主义;High-Tech|硬核科技"},
            {"placement","flat_knolling|整齐平铺;hero_stack|立体主视觉"},
            {"aspect","16:9;1:1;4:3;3:4;9:16"},{"aspectRatio","16:9;1:1;4:3;3:4;9:16"},
            {"model","gemini-nano-banana-2.1|Nano Banana 2.1;gemini-3.0-pro-image|Nano Banana Pro;gemini-3.1-flash-image|Nano Banana 2"},
            {"philosophy","harmonious|有机融构;functional|人机工学;surface_cmf|CMF 与表面肌理;architectural|清晰结构"},
            {"kind","rendering|3D 白模;sketch|手绘草图"},
            {"lighting","commercial_studio|白棚柔光;soft_matte|柔和漫反射;crisp_edge|高反差轮廓光"}
        };

        FrameworkElement ObjectEditor(Dictionary<string,object> seed,Action<Dictionary<string,object>> change,int depth){
            var current=new Dictionary<string,object>(seed);
            var body=new StackPanel {Margin=new Thickness(depth>0?8:0,0,0,0)};
            foreach(var pair in seed){
                string key=pair.Key;
                if(key=="version"||key=="analysis"||key=="source"||key=="candidates")continue;
                string caption;
                if(!ConfigLabels.TryGetValue(key,out caption))caption=key;
                var label=TextOf(caption,"Dim",10.5);
                label.Margin=new Thickness(0,5,0,3);
                body.Children.Add(label);
                body.Children.Add(ConfigEditor(key,pair.Value,value=>{
                    current[key]=value;
                    change(new Dictionary<string,object>(current));
                },depth));
            }
            return body;
        }

        FrameworkElement ConfigEditor(string key,object value,Action<object> change,int depth){
            var nested=value as Dictionary<string,object>;
            if(nested!=null&&depth<6)return ObjectEditor(nested,change,depth+1);
            if(value is bool)return Toggle((bool)value,change);
            if((key=="strength"||key=="scale")&&(value is int||value is double||value is decimal))
                return RangeEditor(0,100,5,value,change);
            string known;
            if(ConfigOptions.TryGetValue(key,out known)){
                var options=new List<object>();
                foreach(string item in known.Split(';')){
                    string[] parts=item.Split('|');
                    options.Add(new Dictionary<string,object>{{"value",parts[0]},{"label",parts.Length>1?parts[1]:parts[0]}});
                }
                if(value is System.Collections.IList){
                    var selected=ItemsOf(value);
                    foreach(var existing in selected)if(!options.Exists(option=>Object.Equals(OptionValue(option),existing)))options.Add(existing);
                    return MultiChoice(options,selected,options.Count,change);
                }
                if(value is string&&options.Exists(option=>Object.Equals(OptionValue(option),value))){
                    if(key=="style")options.RemoveAll(option=>Char.IsUpper(Convert.ToString(OptionValue(option))[0])!=Char.IsUpper(((string)value)[0]));
                    return Choice(options,value,change);
                }
            }
            if(key=="tags"&&value is System.Collections.IList)
                return Input(String.Join(", ",ItemsOf(value)),"以逗号分隔",false,text=>{
                    var tags=new List<string>();
                    foreach(string item in text.Split(new[]{',','，'}))if(item.Trim()!="")tags.Add(item.Trim());
                    change(tags.ToArray());
                });
            if(value is string)return Input(value,"",key=="notes"||key=="additionalPrompt"||key=="customPrompt",text=>change(text));
            return Input(value??"null","",value is System.Collections.IEnumerable,text=>{
                try{change(json.DeserializeObject(text));}catch(ArgumentException){}catch(InvalidOperationException){}
            });
        }

        void ClearAssetState(){
            HideAssetPreview();
            assets.Clear();
            assetsLoaded=false;
            assetLoad=null;
        }

        static string AssetId(Dictionary<string,object> asset){
            string id=Value.Text(asset,"assetId");
            return id==""?Value.Text(asset,"id"):id;
        }

        static string AssetName(Dictionary<string,object> asset,string id){
            string name=Value.Text(asset,"name");
            return name==""?id.Substring(0,Math.Min(8,id.Length)):name;
        }

        FrameworkElement BuildImageSlot(Dictionary<string,object> field,Action<object> change){
            string key=Value.Text(field,"id");
            int limit=(int)Math.Max(1,Value.Number(field,"maxImages",1));
            bool expanded=false;
            var stack=new StackPanel {AllowDrop=true};
            var selected=new WrapPanel();
            stack.Children.Add(selected);
            var upload=ButtonOf("＋ 上传参考图","上传参考图",async delegate {
                var dialog=new Microsoft.Win32.OpenFileDialog {Filter="图片|*.png;*.jpg;*.jpeg;*.webp",Multiselect=limit>1};
                try{
                    if(RunNativeDialog(()=>dialog.ShowDialog(Window.GetWindow(sheet)))==true)
                        await ImportAssets(key,limit,dialog.FileNames,change);
                }catch(Exception cause){SetNotice(cause.Message,true);}
            });
            upload.Margin=new Thickness(0,0,0,4);
            upload.IsEnabled=CanvasId!="";
            stack.Children.Add(upload);
            var browse=ButtonOf("选择画布素材","选择或收起画布素材",async delegate {
                expanded=!expanded;
                if(expanded&&!assetsLoaded){
                    try{await LoadAssets();}catch(Exception cause){SetNotice(cause.Message,true);}
                }
                RefreshImageSlots();
            });
            browse.IsEnabled=CanvasId!="";
            stack.Children.Add(browse);
            var candidates=new WrapPanel {Margin=new Thickness(0,4,0,0)};
            var available=new ScrollViewer {Content=candidates,MaxHeight=126,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,HorizontalScrollBarVisibility=ScrollBarVisibility.Disabled};
            stack.Children.Add(available);
            Action render=delegate {
                var picked=ItemsOf(Value.Get(values,key));
                HideAssetPreview();
                upload.IsEnabled=CanvasId!=""&&(limit==1||picked.Count<limit);
                selected.Children.Clear();
                candidates.Children.Clear();
                foreach(var raw in picked){
                    string id=Convert.ToString(raw);
                    if(id=="")continue;
                    var asset=assets.Find(item=>AssetId(item)==id);
                    var chip=AddChip(selected,AssetName(asset,id)+" ×",delegate {
                        var updated=ItemsOf(Value.Get(values,key));
                        updated.Remove(id);
                        change(updated.ToArray());
                        RefreshImageSlots();
                    });
                    PaintChip(chip,true);
                    AddAssetHover(chip,id);
                }
                browse.Content=expanded?"收起画布素材":"选择画布素材";
                available.Visibility=expanded?Visibility.Visible:Visibility.Collapsed;
                if(!expanded)return;
                foreach(var asset in assets){
                    string id=AssetId(asset);
                    if(id==""||picked.Contains(id))continue;
                    var chip=AddChip(candidates,AssetName(asset,id),delegate {
                        var updated=ItemsOf(Value.Get(values,key));
                        if(limit==1)updated.Clear();
                        if(updated.Count<limit&&!updated.Contains(id))updated.Add(id);
                        change(updated.ToArray());
                        RefreshImageSlots();
                    });
                    chip.IsEnabled=limit==1||picked.Count<limit;
                    AddAssetHover(chip,id);
                }
                if(candidates.Children.Count==0)candidates.Children.Add(TextOf(assetsLoaded?"暂无其他画布素材":"无法读取画布素材","Dim"));
            };
            stack.Tag=render;
            render();
            stack.DragOver+=delegate(object sender,DragEventArgs args){
                args.Effects=!busy&&upload.IsEnabled&&args.Data.GetDataPresent(DataFormats.FileDrop)?DragDropEffects.Copy:DragDropEffects.None;
                args.Handled=true;
            };
            stack.Drop+=async delegate(object sender,DragEventArgs args){
                args.Handled=true;
                var files=args.Data.GetData(DataFormats.FileDrop) as string[];
                if(files!=null&&upload.IsEnabled)await ImportAssets(key,limit,files,change);
            };
            return stack;
        }

        void RefreshImageSlots(){
            foreach(var element in editors.Values){
                var refresh=element.Tag as Action;
                if(refresh!=null)refresh();
            }
        }

        async Task LoadAssets(){
            if(assetLoad==null)assetLoad=FetchAssets(navigation);
            try{await assetLoad;}finally{assetLoad=null;}
        }

        async Task FetchAssets(int view){
            var result=await call(new {action="assets",canvasId=CanvasId});
            if(view!=navigation)return;
            foreach(var row in Value.List(result,"assets"))RememberAsset(Value.Map(row));
            assetsLoaded=true;
        }

        void RememberAsset(Dictionary<string,object> asset){
            string id=AssetId(asset);
            if(id!=""&&!assets.Exists(row=>AssetId(row)==id))assets.Add(asset);
        }

        async Task ImportAssets(string key,int limit,string[] files,Action<object> change){
            if(busy||CanvasId=="")return;
            SetBusy(true);
            SetNotice("正在上传参考图…");
            try{
                var picked=ItemsOf(Value.Get(values,key));
                foreach(string file in files){
                    if(limit>1&&picked.Count>=limit)break;
                    string extension=Path.GetExtension(file).ToLowerInvariant();
                    string mime=extension==".png"?"image/png":extension==".webp"?"image/webp":extension==".jpg"||extension==".jpeg"?"image/jpeg":null;
                    if(mime==null)throw new InvalidOperationException("仅支持 PNG、JPEG 和 WebP 图片。");
                    string name=Path.GetFileName(file);
                    var asset=await call(new {action="import",canvasId=CanvasId,file,name,mimeType=mime});
                    string id=AssetId(asset);
                    if(id=="")throw new InvalidOperationException("平台未返回参考图 ID");
                    if(Value.Text(asset,"name")=="")asset["name"]=name;
                    RememberAsset(asset);
                    if(limit==1)picked.Clear();
                    if(!picked.Contains(id))picked.Add(id);
                    change(picked.ToArray());
                    if(limit==1)break;
                }
                SetNotice("");
            }catch(Exception cause){SetNotice(cause.Message,true);}
            finally{RefreshImageSlots();SetBusy(false);}
        }

        void AddAssetHover(Button button,string id){
            button.MouseEnter+=async delegate {
                HideAssetPreview();
                assetAnchor=button;
                int revision=assetHoverRevision;
                try{
                    await Task.Delay(180);
                    if(!IsAssetHoverCurrent(button,revision))return;
                    BitmapImage bitmap;
                    if(!assetPreviews.TryGetValue(id,out bitmap)){
                        var result=await call(new {action="asset-preview",canvasId=CanvasId,assetId=id});
                        if(!Value.Boolean(result,"available"))return;
                        bitmap=FloatingApp.DecodePreview(Value.Text(result,"data"));
                        if(assetPreviews.Count>=24)assetPreviews.Clear();
                        assetPreviews[id]=bitmap;
                    }
                    if(!IsAssetHoverCurrent(button,revision))return;
                    if(assetPreview==null){
                        assetImage=new Image {Height=120,Width=150,Stretch=Stretch.Uniform};
                        assetPreview=new Border {Child=assetImage,CornerRadius=new CornerRadius(8),Padding=new Thickness(5),BorderThickness=new Thickness(1),HorizontalAlignment=HorizontalAlignment.Right,VerticalAlignment=VerticalAlignment.Top,IsHitTestVisible=false};
                        assetPreview.SetResourceReference(Border.BackgroundProperty,"DshBg2");
                        assetPreview.SetResourceReference(Border.BorderBrushProperty,"DshLineHi");
                        Grid.SetRowSpan(assetPreview,3);
                        sheet.Children.Add(assetPreview);
                    }
                    assetImage.Source=bitmap;
                    double rowTop=button.TranslatePoint(new Point(0,0),sheet).Y;
                    double top=rowTop>=142?rowTop-142:rowTop+button.ActualHeight+4;
                    assetPreview.Margin=new Thickness(0,Math.Max(0,Math.Min(top,sheet.ActualHeight-134)),9,0);
                    assetPreview.Visibility=Visibility.Visible;
                }catch(Exception){}
            };
            button.MouseLeave+=delegate {if(assetAnchor==button)HideAssetPreview();};
            button.Unloaded+=delegate {if(assetAnchor==button)HideAssetPreview();};
        }

        bool IsAssetHoverCurrent(Button button,int revision){
            return revision==assetHoverRevision&&button.IsLoaded&&button.IsVisible&&button.IsMouseOver&&detailOpen&&!busy;
        }

        void HideAssetPreview(){
            assetHoverRevision++;
            assetAnchor=null;
            if(assetPreview!=null)assetPreview.Visibility=Visibility.Collapsed;
        }
    }
}
