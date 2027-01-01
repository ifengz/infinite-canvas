param([string]$Format)
$ErrorActionPreference='Stop'
$script:lastBeat=[datetime]::MinValue
function Test-EmptyEditor($value,$className){
    if($null -eq $value -or $value -isnot [string] -or $null -eq $className -or $className -isnot [string]){return $false}
    $text=$value.Trim()
    # 新会话有时只剩一个空格，Quill 此时不会附加 ql-blank。占位文案仍须有明确的空白标记。
    if($text -ceq ''){return $className -cmatch '(^|\s)ql-editor(\s|$)'}
    if($className -cnotmatch '(^|\s)ql-blank(\s|$)'){return $false}
    return $text -ceq 'Ask Gemini' -or $text -ceq 'Try @ for more'
}
function Write-Stage($progress,$label){
    if($win){
        if($win.HasExited){throw 'Expected one Gemini window'}
        if(Get-Process LogonUI -ErrorAction SilentlyContinue | Where-Object SessionId -eq $win.SessionId){throw 'Locked'}
    }
    $script:percent=$progress
    $script:note=$label
    $script:lastBeat=Get-Date
    [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'status'),"$progress|$label")
}
try {
    if(Get-Process LogonUI -ErrorAction SilentlyContinue | Where-Object SessionId -eq (Get-Process -Id $PID).SessionId){throw 'Locked'}
    if($Format -ne 'probe'){Write-Stage 5 '正在连接 Gemini Desktop'}
    Add-Type -AssemblyName UIAutomationClient
    $win = @(Get-Process Gemini -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0)
    if($win.Count -ne 1){throw 'Expected one Gemini window'}
    $win=$win[0]
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($win.MainWindowHandle)
    function elements($base=$root){
        # 全树扫描很慢，复用当前阶段文案刷新心跳，避免下载核对菜单时被误判 35 秒无响应。
        if($Format -ne 'probe' -and ((Get-Date)-$script:lastBeat).TotalSeconds -ge 5){
            Write-Stage $script:percent $script:note
        }
        $items=$base.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
        # 长会话提醒会暂时替换整个聊天区。仅在任务持锁时确认这一条提醒。
        if($base -eq $root -and ($items | Where-Object {$_.Current.Name -ceq 'Time for a break?'})){
            if($Format -eq 'probe'){throw 'Break reminder'}
            $buttons=@($items | Where-Object {$_.Current.Name -ceq 'Got it' -and $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Button'})
            if($buttons.Count -ne 1){throw 'Break reminder'}
            Write-Stage $script:percent '正在关闭 Gemini 休息提醒'
            Invoke-Control $buttons[0]
            for($read=0;$read -lt 20;$read++){
                Start-Sleep -Milliseconds 500
                $items=$base.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
                if($items | Where-Object {$_.Current.Name -eq 'Enter a prompt for Gemini'}){return $items}
            }
            throw 'Break reminder'
        }
        $items
    }
    $ErrorActionPreference='Stop'
    if($win.Path -notlike "$env:LOCALAPPDATA\Google\Gemini\*\Gemini.exe"){throw 'Wrong app'}
    function Find-Control($name,$base=$root){
        $matchesFound=@(elements $base | Where-Object {$_.Current.Name -eq $name})
        if($matchesFound.Count -ne 1){throw "Expected one $name, got $($matchesFound.Count)"}
        $matchesFound[0]
    }
    function Invoke-Control($control){$control.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()}
    function Get-Field($control){$control.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)}
    function Get-Editor {
        $until=(Get-Date).AddSeconds(3)
        do {
            $editors=@(elements | Where-Object {$_.Current.Name -eq 'Enter a prompt for Gemini'})
            if($editors.Count -ne 0){break}
            Start-Sleep -Milliseconds 400
        } while((Get-Date) -lt $until)
        # 窄窗展开侧边栏后，编辑区会被隐藏。只在独占桌面的任务内恢复窗口。
        if(!$editors.Count -and $Format -ne 'probe' -and $root.Current.BoundingRectangle.Width -lt 700){
            $window=$root.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern)
            if($window.Current.CanMaximize){
                $window.SetWindowVisualState([System.Windows.Automation.WindowVisualState]::Maximized)
                $until=(Get-Date).AddSeconds(5)
                do {
                    Start-Sleep -Milliseconds 400
                    $editors=@(elements | Where-Object {$_.Current.Name -eq 'Enter a prompt for Gemini'})
                } while(!$editors.Count -and (Get-Date) -lt $until)
            }
        }
        if($editors.Count -ne 1){throw 'Expected one Enter a prompt'}
        $control=$editors[0]
        $field=Get-Field $control
        $empty=Test-EmptyEditor $field.Current.Value $control.Current.ClassName
        if($empty -and $control.Current.ClassName -notmatch 'ql-blank' -and (elements $control | Where-Object {$_.Current.Name.Trim() -or $_.Current.ControlType.ProgrammaticName -ne 'ControlType.Text'})){$empty=$false}
        [pscustomobject]@{Field=$field;Empty=$empty}
    }
    $newChatUrl='https://gemini.google.com/app'
    function Get-Topic([switch]$NewChat){
        $until=(Get-Date).AddSeconds(15)
        do {
            $docs=@(elements | Where-Object {$_.Current.ControlType.ProgrammaticName -eq 'ControlType.Document'})
            $urls=@($docs | ForEach-Object {(Get-Field $_).Current.Value} | Where-Object {$_ -cmatch '^https://gemini\.google\.com/app(/[a-zA-Z0-9_-]+)?$'})
            if($urls.Count -gt 1){throw 'Ambiguous document'}
            if($urls.Count -eq 1 -and (!$NewChat -or $urls[0] -ceq $newChatUrl)){return $urls[0]}
            Start-Sleep -Milliseconds 400
        } while((Get-Date) -lt $until)
        if($urls.Count -eq 1){throw 'New chat failed'}
        throw "未识别到 Gemini 会话（等待 15 秒，文档数 $($docs.Count)）"
    }
    function Wait-Control($name){
        for($i=0;$i -lt 120;$i++){
            if(elements | Where-Object {$_.Current.Name -eq $name}){return}
            if($i % 6 -eq 0){Write-Stage $script:percent $script:note}
            Start-Sleep -Milliseconds 400
        }
        throw "Missing $name"
    }
    function Get-SavedLayer($path){
        # Windows 保存窗口可能自动追加默认扩展名。只接受本任务、本层的唯一候选。
        $paths=@($path,"$path.jpeg","$path.jpg","$path.png")
        $files=@(Get-Item -LiteralPath $paths -ErrorAction SilentlyContinue)
        if($files.Count -gt 1){throw 'Ambiguous download'}
        if($files.Count -eq 1){return $files[0]}
    }
    function Publish-Value($file,$value){
        $path=Join-Path $PSScriptRoot $file
        [IO.File]::WriteAllText("$path.part",$value)
        [IO.File]::Move("$path.part",$path)
    }
    $job=$null
    $titles=@('背景','中景','主体')
    if(Test-Path -LiteralPath 'job.json'){
        $job=Get-Content -Raw -Encoding UTF8 -LiteralPath 'job.json' | ConvertFrom-Json
        $titles=@()
        $prompt='请直接把上传的照片拆成独立可下载的完整画幅图层。请按画面内容自行规划最有用的 2 至 6 层，简单图片只需背景和主体，多件物品或有前后遮挡的场景按需要分开。请先以纯文本单独一行回复 LAYERS=层数|底层名称|下一层名称|… ，层数用实际阿拉伯数字，各层用不同的简短中文名，按从底到顶顺序列全，不使用省略号。然后在本条回复内依次生成清单里的每一张独立图片，每层一张。第一张为完全不透明的背景底板，补全被遮挡部分。其余每张只保留该层物体并补全被遮挡部分，其他区域必须是真实 Alpha=0 的透明 PNG，不能用棋盘格、白底或阴影代替透明。所有图层同一尺寸、保持原图比例、原位置和颜色，叠加还原原图。不居中、不裁剪、不拼图、图中不加字。'
        $prompt+=" 任务编号 $($job.Nonce)，编号不要出现在图片中。"
    } else {
        # 旧画布服务器的 /layers 协议只接受三张图。
        $prompt='请直接把上传的照片按原始比例和构图拆成三张独立可下载的完整画幅图层，按从底到顶顺序输出。第一张为不透明的远景背景层，补全遮挡区域。第二张为中景环境或配件层，去除主体并补全被主体遮挡部分，其他区域透明。第三张为主要物体及其完整细节，其他区域透明。风景照请将天空、地面或水面、主体建筑及相连道路分别放在这三层。三张严格保持同一尺寸、原坐标和颜色，不居中、不裁剪、不拼图、不加字。后两张必须是真实 Alpha 透明 PNG，不能用棋盘格或白底。'
        $prompt+=' 若原图是透明底的独立产品，请把原产品本身拆开，第一张为完整不透明底板，第二张为透明底上的产品机身，第三张只保留透明底上的前置零部件（如镜头）。第二和第三张导出 RGBA PNG，轮廓外像素 Alpha=0。'
        $prompt+=" 任务编号 $([guid]::NewGuid().ToString('N'))，编号不要出现在图片中。"
    }
    function Assert-Chat {
        if((Find-Control 'Chat').GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Current.ToggleState -ne 'On'){throw 'Not Chat'}
        if((Get-Topic) -cne $newChatUrl){throw 'Not new chat'}
        $null=Find-Control 'Remove attachment'
    }
    function Test-ReturnedPrompt {
        if(!$job -or $job.Topic -or (Get-Editor).Field.Current.Value.Trim() -cne $prompt){return $false}
        if((Get-Topic) -cne $newChatUrl -or (elements | Where-Object {$_.Current.Name -match '^(Remove attachment|Stop response)$' -or $_.Current.AutomationId -like 'model-response-message-content*'})){return $false}
        # Gemini 发送失败时可能把整段指令退回输入框。只清理含本任务随机编号的完整原文。
        $editor=Get-Editor
        if($editor.Field.Current.Value.Trim() -cne $prompt){throw 'Draft'}
        $editor.Field.SetValue('')
        return $true
    }
    if(elements | Where-Object {$_.Current.Name -match '^(Sign in|Log in|登录)$'}){throw 'Signed out'}
    $until=(Get-Date).AddMinutes(2)
    while(elements | Where-Object {$_.Current.Name -eq 'Stop response'}){
        if($Format -eq 'probe' -or (Get-Date) -ge $until){throw 'Busy'}
        Write-Stage 6 '正在等待上一次 Gemini 生成结束'
        Start-Sleep -Seconds 3
    }
    if(elements | Where-Object {$_.Current.Name -match '^blob:null/[a-f0-9-]+ — Gemini$|^打开 — Gemini$' -and $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Window'}){throw 'Pending dialog'}
    if($job.Resume -and (Test-ReturnedPrompt)){throw 'Returned prompt'}
    if(-not (Get-Editor).Empty -or (elements | Where-Object {$_.Current.Name -match '^(Remove attachment|Send message)'})){throw 'Busy'}
    if($Format -eq 'probe'){return}
    function Find-TopicLink {
        elements | Where-Object {
            $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Hyperlink' -and (Get-Field $_).Current.Value -ceq $topic
        }
    }
    function Send-Task {
        Write-Stage 10 '正在打开对话并上传原图'
        if((Get-Topic) -cne $newChatUrl){Invoke-Control (Find-Control 'New chat')}
        $null=Get-Topic -NewChat
        if(-not (Get-Editor).Empty -or (elements | Where-Object {$_.Current.Name -eq 'Remove attachment'})){throw 'Busy'}
        $upload=(Find-Control 'Upload & tools').GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern)
        if($upload.Current.ExpandCollapseState -ne 'Expanded'){$upload.Expand()}
        Start-Sleep -Milliseconds 500
        $files=@(elements | Where-Object {$_.Current.Name -match '^(Upload )?files[.] Documents, data, code files$'})
        if($files.Count -ne 1){throw 'Upload menu'}
        Invoke-Control $files[0]
        Start-Sleep -Milliseconds 900
        Wait-Control '打开 — Gemini'
        $filePath=(Resolve-Path "input.$Format").Path
        $dialog=Find-Control '打开 — Gemini'
        $field=Get-Field (Find-Control '文件名：' $dialog)
        $field.SetValue($filePath)
        if($field.Current.Value -ne $filePath){throw 'Wrong filename'}
        Invoke-Control (Find-Control '选择' $dialog)
        Wait-Control 'Remove attachment'
        Wait-Control 'Send message'
        Start-Sleep -Seconds 5
        Assert-Chat
        $editor=Get-Editor
        if(-not $editor.Empty){throw 'Draft'}
        $editor.Field.SetValue($prompt)
        Start-Sleep -Milliseconds 700
        Assert-Chat
        $actual=(Get-Editor).Field.Current.Value.Trim()
        if($actual -cne $prompt){
            # Removing our attachment can reset the editor. Restore any text entered during the upload.
            if($actual.Contains($prompt) -and (Get-Editor).Field.Current.Value.Trim() -ceq $actual){
                $draft=$actual.Replace($prompt,'')
                Invoke-Control (Find-Control 'Remove attachment')
                Start-Sleep -Milliseconds 600
                $field=(Get-Editor).Field
                if((Get-Editor).Empty -or $field.Current.Value.Trim() -ceq $actual){$field.SetValue($draft)}
            }
            throw 'Prompt mismatch'
        }
        if($job){
            Publish-Value 'ready' '1'
            $until=(Get-Date).AddSeconds(20)
            while(!(Test-Path -LiteralPath 'permit')){
                if((Get-Date) -ge $until){throw 'Missing permit'}
                Start-Sleep -Milliseconds 200
            }
            Assert-Chat
            if((Get-Editor).Field.Current.Value.Trim() -cne $prompt){throw 'Prompt mismatch'}
        }
        Invoke-Control (Find-Control 'Send message')
        Write-Stage 25 '已发送，正在确认 Gemini 会话'
        Wait-Control $prompt
    }
    if($job.Resume){
        Write-Stage 20 '正在核对原任务，只补取缺少的图层'
        $topic=$job.Topic
        $current=Get-Topic
        if(!$topic){$topic=$current}
        if($current -cne $topic){
            $links=@(Find-TopicLink)
            if(!$links.Count){
                $buttons=@(elements | Where-Object {$_.Current.Name -eq 'Main menu'})
                if($buttons.Count -eq 1){Invoke-Control $buttons[0]}
                $until=(Get-Date).AddSeconds(10)
                do {
                    Start-Sleep -Milliseconds 500
                    $links=@(Find-TopicLink)
                } while(!$links.Count -and (Get-Date) -lt $until)
            }
            if($links.Count -ne 1 -or -not (Get-Editor).Empty -or (Get-Topic) -cne $current){throw 'Cannot resume'}
            Invoke-Control $links[0]
            $until=(Get-Date).AddSeconds(15)
            while((Get-Topic) -cne $topic){
                if((Get-Date) -ge $until){throw 'Cannot resume'}
                Start-Sleep -Milliseconds 500
            }
        }
    } else {
        Send-Task
        # Gemini can keep /app until the first reply. Bind to the unique prompt until the URL settles.
        $topic=Get-Topic
    }
    $deadline=(Get-Date).AddMinutes(12)
    $nextCheck=(Get-Date).AddMinutes(4)
    function Get-TaskControls {
        # Only /app -> the first URL carrying this unique prompt may change the binding.
        $until=(Get-Date).AddSeconds(15)
        do {
            $current=Get-Topic
            if($topic -cne $newChatUrl -and $current -cne $topic){throw 'Topic changed'}
            $controls=elements
            $matchesFound=@($controls | Where-Object {$_.Current.Name -ceq $prompt})
            if($matchesFound.Count -gt 1){throw 'Topic changed'}
            if($matchesFound.Count -eq 1){
                $script:topic=$current
                if($job -and $current -cne $newChatUrl -and !$script:topicPublished){
                    Publish-Value 'topic' $current
                    $script:topicPublished=$true
                }
                return $controls
            }
            Start-Sleep -Milliseconds 500
        } while((Get-Date) -lt $until)
        throw 'Topic changed'
    }
    $idleSince=$null
    while($true){
        $controls=Get-TaskControls
        $busy=$controls | Where-Object {$_.Current.Name -eq 'Stop response'}
        if(!$busy -and ($controls | Where-Object {$_.Current.Name -eq 'Good response'})){break}
        if($busy){$idleSince=$null}
        elseif(!$idleSince){$idleSince=Get-Date}
        elseif(((Get-Date)-$idleSince).TotalSeconds -gt 15){
            if($topic -ceq $newChatUrl -and (Test-ReturnedPrompt)){throw 'Returned prompt'}
            throw 'Rejected'
        }
        if((Get-Date) -gt $deadline){throw 'Timeout waiting for reply'}
        # The desktop client sometimes leaves Stop response visible after the server has finished.
        if($busy -and (Get-Date) -ge $nextCheck -and $topic -cne $newChatUrl){
            $nextCheck=(Get-Date).AddMinutes(4)
            if(@(Find-TopicLink).Count -eq 1 -and (Get-Editor).Empty){
                Write-Stage 35 '正在重新打开原对话核对结果'
                if((Get-Topic) -cne $topic){throw 'Topic changed'}
                Invoke-Control (Find-Control 'New chat')
                $null=Get-Topic -NewChat
                $links=@(Find-TopicLink)
                if($links.Count -ne 1 -or -not (Get-Editor).Empty){throw 'Topic changed'}
                Invoke-Control $links[0]
                Wait-Control $prompt
                Start-Sleep -Seconds 3
                $idleSince=$null
                continue
            }
        }
        if($controls | Where-Object {$_.Current.Name -match '^(Try again|Retry|Something went wrong|You.ve reached your limit|Sign in)$'}){throw 'Rejected'}
        $minutes=[Math]::Ceiling(($deadline-(Get-Date)).TotalMinutes)
        Write-Stage 35 "Gemini 正在生成，最多再等 $minutes 分钟，可停止"
        Start-Sleep -Seconds 2
    }
    function Read-LayerPlan($parts,$slots){
        $text=($parts | Where-Object {$_.Current.ControlType.ProgrammaticName -eq 'ControlType.Text'} | ForEach-Object {$_.Current.Name}) -join ''
        # Desktop 的纯图片回复只给就绪状态和独立的 generated-image 区块，未提供层名。
        if($text.Trim() -ceq 'Your image is ready.' -and $slots.Count -ge 2 -and $slots.Count -le 6){
            '背景'
            for($index=1;$index -lt $slots.Count;$index++){"图层 $($index+1)"}
            return
        }
        $text=$text.Replace('Your image is ready.','')
        $lines=@($text -split '[\r\n]+' | Where-Object {$_ -match 'LAYERS\s*[=＝]'})
        if($lines.Count -ne 1 -or $lines[0].Trim() -notmatch '^LAYERS\s*[=＝]\s*([2-6])\s*[|｜](.+)$'){return}
        $expected=[int]$Matches[1]
        $names=@($Matches[2] -split '[|｜]' | ForEach-Object {$_.Trim()})
        if($names.Count -ne $expected -or @($names | Select-Object -Unique).Count -ne $expected){return}
        foreach($name in $names){if(!$name -or $name.Length -gt 24){return}}
        $names
    }
    function Get-ImageMenus([switch]$Confirm){
        # 反馈按钮可能先于最后一张图出现。清单、图片及对应操作都齐全后再确认一次。
        $until=(Get-Date).AddSeconds(15)
        $ready=''
        $stableSince=$null
        do {
            $all=Get-TaskControls
            $groups=@($all | Where-Object {$_.Current.AutomationId -like 'model-response-message-content*'})
            $busy=[bool]($all | Where-Object {$_.Current.Name -eq 'Stop response'})
            $parts=@()
            if($groups.Count -eq 1){$parts=@(elements $groups[0])}
            $slots=@($parts | Where-Object {$_.Current.ClassName -match '^generated-image(\s|$)' -and $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Group'})
            $plan=$titles
            if($job){$plan=@(Read-LayerPlan $parts $slots)}
            $menus=@($parts | Where-Object {$_.Current.Name -eq 'More options' -and $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Button'})
            $edits=@($parts | Where-Object {$_.Current.Name -like 'Edit image*' -and $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Button'})
            $images=@($parts | Where-Object {$_.Current.ControlType.ProgrammaticName -eq 'ControlType.Image' -and $_.Current.ClassName -match '(^|\s)loaded(\s|$)'})
            $counts="回复 $($groups.Count)，图片区块 $($slots.Count)，图片 $($images.Count)，编辑 $($edits.Count)，图片菜单 $($menus.Count)/$($plan.Count)"
            if(!$plan.Count){$counts+='，缺少有效分层清单'}
            $key=$plan -join '|'
            if($titles.Count -and $plan.Count -and ($titles -join '|') -cne $key){throw 'Plan changed'}
            $finished=$all | Where-Object {$_.Current.Name -eq 'Good response'}
            if(!$busy -and $finished -and $topic -cne $newChatUrl -and $plan.Count -ge 2 -and $slots.Count -eq $plan.Count -and $menus.Count -eq $plan.Count -and $edits.Count -eq $plan.Count -and $images.Count -eq $plan.Count){
                if($ready -cne $key){$stableSince=Get-Date}
                $native=$job -and ($parts | Where-Object {$_.Current.Name -ceq 'Your image is ready.'}) -and !($parts | Where-Object {$_.Current.Name -match 'LAYERS'})
                if(!$Confirm -or ($ready -ceq $key -and (!$native -or ((Get-Date)-$stableSince).TotalSeconds -ge 5))){
                    for($slot=0;$slot -lt $slots.Count;$slot++){
                        $controls=elements $slots[$slot]
                        $ownMenu=@($controls | Where-Object {$_.Current.Name -eq 'More options'})
                        if($ownMenu.Count -ne 1 -or $ownMenu[0] -ne $menus[$slot] -or !($controls -contains $images[$slot]) -or !($controls -contains $edits[$slot])){throw 'Menu mismatch'}
                    }
                    if(!$titles.Count){
                        $script:titles=$plan
                        Publish-Value 'titles' (ConvertTo-Json -InputObject $plan -Compress)
                    }
                    return $menus
                }
                $ready=$key
            } else {
                $ready=''
                $Confirm=$true
                if($busy){$counts+='，仍在生成'}
                Write-Stage $script:percent "正在核对第 $($i+1) 层（$counts）"
            }
            Start-Sleep -Milliseconds 500
        } while((Get-Date) -lt $until)
        if(!$busy -and $finished -and !$plan.Count -and !$slots.Count -and !$images.Count -and !$menus.Count){
            $text=($parts | Where-Object {$_.Current.ControlType.ProgrammaticName -eq 'ControlType.Text'} | ForEach-Object {$_.Current.Name}) -join ''
            if($text.Trim() -and $text -notmatch 'Your image is ready[.]|LAYERS\s*[=＝]'){throw 'Text only'}
        }
        throw "图层核对超时（第 $($i+1) 层，等待 15 秒，$counts）"
    }

    $i=[int]$job.Skip
    Write-Stage 45 '正在核对图层清单及图片'
    $options=Get-ImageMenus -Confirm
    if($i -ge $titles.Count){throw 'Plan changed'}
    for(;$i -lt $titles.Count;$i++){
        Write-Stage (50+[math]::Floor(44*$i/$titles.Count)) "正在下载第 $($i+1)/$($titles.Count) 层 · $($titles[$i])"
        foreach($option in $options){
            $menu=$option.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern)
            if($menu.Current.ExpandCollapseState -eq 'Expanded'){$menu.Collapse()}
        }
        Start-Sleep -Milliseconds 900
        if(elements | Where-Object {$_.Current.Name -eq 'Download'}){throw 'Stale download menu'}
        $options=Get-ImageMenus
        $options[$i].GetCurrentPattern([System.Windows.Automation.ScrollItemPattern]::Pattern).ScrollIntoView()
        Start-Sleep -Milliseconds 1200
        for($attempt=0;$attempt -lt 3;$attempt++){
            $options=Get-ImageMenus
            $target=$options[$i].GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern)
            if($target.Current.ExpandCollapseState -eq 'Expanded'){break}
            if(elements | Where-Object {$_.Current.Name -eq 'Download'}){throw 'Unexpected menu'}
            $target.Expand()
            Start-Sleep -Milliseconds 1800
        }
        $options=Get-ImageMenus
        $expanded=@($options | Where-Object {$_.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Current.ExpandCollapseState -eq 'Expanded'})
        if($expanded.Count -ne 1 -or $expanded[0] -ne $options[$i]){throw 'Menu mismatch'}
        if((Get-Topic) -cne $topic){throw 'Topic changed'}
        $download=Find-Control 'Download'
        $invokeFailed=$false
        try {Invoke-Control $download} catch {$invokeFailed=$true}
        # 保存窗口迟到时禁止再次点击，防止上一层的弹窗被当作下一层。
        $until=(Get-Date).AddSeconds(65)
        while($true){
            $dialogs=@(elements | Where-Object {$_.Current.Name -match '^blob:null/[a-f0-9-]+ — Gemini$' -and $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Window'})
            if($dialogs.Count -gt 1){throw 'Ambiguous save dialog'}
            if($dialogs.Count -eq 1 -and (elements $dialogs[0] | Where-Object {$_.Current.Name -eq '文件名：'})){break}
            if((Get-Date) -ge $until){throw 'Missing save dialog'}
            Start-Sleep -Milliseconds 400
        }
        $dialog=$dialogs[0]
        $field=Get-Field (Find-Control '文件名：' $dialog)
        $path=Join-Path $PSScriptRoot "layer-$i.part"
        if(Get-SavedLayer $path){throw 'Output exists'}
        $field.SetValue($path)
        if($field.Current.Value -ne $path){throw 'Save path mismatch'}
        $save=Find-Control '保存' $dialog
        try {Invoke-Control $save} catch {$invokeFailed=$true}
        $length=0
        for($attempt=0;$attempt -lt 80;$attempt++){
            if($attempt % 15 -eq 0){Write-Stage $script:percent $script:note}
            Start-Sleep -Milliseconds 400
            $file=Get-SavedLayer $path
            if($file -and $length -gt 0 -and $file.Length -eq $length){break}
            if($file){$length=$file.Length}
        }
        if($attempt -eq 80){if($invokeFailed){throw 'Download failed'};throw 'Missing file'}
        Wait-Control $prompt
        if((Get-Topic) -cne $topic){throw 'Topic changed'}
        $options=Get-ImageMenus
        [IO.File]::Move($file.FullName,(Join-Path $PSScriptRoot "layer-$i.bin"))
    }
} catch {
    $line=$_.InvocationInfo.ScriptLineNumber
    if($job -and $_.Exception.Message -in @('Missing file','Download failed','Menu mismatch','Stale download menu')){
        Publish-Value 'retry-download' '1'
    }
    $reason=switch -Wildcard ($_.Exception.Message){
        'Locked' {'Windows 已锁屏，请解锁后重试'}
        'Break reminder' {'Gemini 正在显示休息提醒，请检查桌面窗口'}
        '未识别到 Gemini 会话*' {"$script:note 时，$_，请检查窗口和对话框"}
        'Ambiguous document' {'检测到多个 Gemini 会话，已停止操作'}
        'New chat failed' {"$script:note 时，等待 Gemini 切换到新会话超时"}
        'Not new chat' {'Gemini 已离开新会话，任务未发送'}
        'Missing save dialog' {"$script:note 时，65 秒内未找到保存窗口，请检查是否有待处理的下载";break}
        'Missing permit' {'画布未确认发送许可，已停止';break}
        'Pending dialog' {'Gemini 有待处理的打开或保存窗口，请关闭后重试'}
        'Ambiguous download' {'本层出现多个下载文件，已停止接收'}
        'Menu mismatch' {'下载菜单与图层不匹配'}
        'Plan changed' {'原回复图层清单已变化，已停止下载'}
        'Cannot resume' {'无法定位原任务会话，已停止续传，请检查 Gemini 对话记录'}
        'Download failed' {"$script:note 失败，Gemini 下载操作未完成"}
        'Missing file' {"$script:note 超时，文件未保存完成";break}
        'Prompt mismatch' {'Gemini 输入内容已变化，任务未发送，请检查草稿后再重试'}
        'Draft' {'Gemini 有未发送的草稿，已停止提交'}
        'Upload menu' {'找不到 Gemini 文件上传菜单'}
        'Expected one New chat*' {'无法定位 Gemini 新会话按钮'}
        'Missing *' {"缺少桌面控件（步骤 $line），请检查 Gemini 窗口"}
        'Signed out' {'Gemini 未登录，请登录后重试'}
        'Expected one Enter a prompt*' {'Gemini 输入框不可用，请检查登录和窗口状态'}
        'Busy' {'桌面有待发送内容或正在生成，请先处理当前对话'}
        'Topic changed' {'桌面对话已切换，已停止接收图片'}
        'Text only' {'Gemini 只返回了文字，未生成图片。重试只会核对原对话。要重新生成，请选中原图再次拆层'}
        '图层核对超时*' {$_}
        'Timeout waiting*' {'生成超过 12 分钟，请检查 Gemini 回复后重试'}
        'Returned prompt' {'Gemini 将指令退回输入框，未确认创建会话。请检查桌面网络后从原图发起新拆层'}
        'Rejected' {'Gemini 未返回可用回复，请检查桌面提示、网络和可用额度'}
        'Expected one Remove attachment*' {'图片附件状态异常，请清理 Gemini 当前草稿后重试'}
        'Expected one Chat*' {'请将 Gemini 切换到普通聊天并关闭其他对话窗口'}
        'Expected one Send message*' {'原图未能上传，请检查桌面网络和附件'}
        'Expected one Gemini window' {'请打开并登录一个 Gemini 桌面窗口'}
        default {"$script:note 时中断（步骤 $line），请检查桌面窗口和下载对话框"}
    }
    [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'failure'),$reason)
    exit 1
}
