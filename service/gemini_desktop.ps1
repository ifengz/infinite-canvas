param([string]$Format)
$ErrorActionPreference='Stop'
$script:lastBeat=[datetime]::MinValue
function Test-EmptyEditor($value,$className){
    if($null -eq $value -or $value -isnot [string] -or $null -eq $className -or $className -isnot [string]){return $false}
    if($className -cnotmatch '(^|\s)ql-blank(\s|$)'){return $false}
    $text=([string]$value).Trim()
    return $text -ceq '' -or $text -ceq 'Ask Gemini' -or $text -ceq 'Try @ for more'
}
function Write-Stage($progress,$label){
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
        if($Format -ne 'probe' -and ((Get-Date)-$script:lastBeat).TotalSeconds -ge 5){Write-Stage $script:percent $script:note}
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
        if($editors.Count -ne 1){throw 'Expected one Enter a prompt'}
        $control=$editors[0]
        $field=Get-Field $control
        [pscustomobject]@{Field=$field;Empty=(Test-EmptyEditor $field.Current.Value $control.Current.ClassName)}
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
    $prompt='请直接把上传的照片按原始比例和构图拆成三张独立可下载的完整画幅图层，按从底到顶顺序输出。第一张为不透明的远景背景层，补全遮挡区域。第二张为中景环境或配件层，去除主体并补全被主体遮挡部分，其他区域透明。第三张为主要物体及其完整细节，其他区域透明。风景照请将天空、地面或水面、主体建筑及相连道路分别放在这三层。三张严格保持同一尺寸、原坐标和颜色，不居中、不裁剪、不拼图、不加字。后两张必须是真实 Alpha 透明 PNG，不能用棋盘格或白底。'
    $prompt+=' 若原图是透明底的独立产品，请把原产品本身拆开，第一张为完整不透明底板，第二张为透明底上的产品机身，第三张只保留透明底上的前置零部件（如镜头）。第二和第三张导出 RGBA PNG，轮廓外像素 Alpha=0。'
    $prompt+=" 任务编号 $([guid]::NewGuid().ToString('N'))，编号不要出现在图片中。"
    function Assert-Chat {
        if((Find-Control 'Chat').GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Current.ToggleState -ne 'On'){throw 'Not Chat'}
        if((Get-Topic) -cne $newChatUrl){throw 'Not new chat'}
        $null=Find-Control 'Remove attachment'
    }
    if(elements | Where-Object {$_.Current.Name -match '^(Sign in|Log in|登录)$'}){throw 'Signed out'}
    $until=(Get-Date).AddMinutes(2)
    while(elements | Where-Object {$_.Current.Name -eq 'Stop response'}){
        if($Format -eq 'probe' -or (Get-Date) -ge $until){throw 'Busy'}
        Write-Stage 6 '正在等待上一次 Gemini 生成结束'
        Start-Sleep -Seconds 3
    }
    if(-not (Get-Editor).Empty -or (elements | Where-Object {$_.Current.Name -match '^(Remove attachment|Send message)'})){throw 'Busy'}
    if($Format -eq 'probe'){return}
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
    Invoke-Control (Find-Control 'Send message')
    Write-Stage 25 '已发送，正在确认 Gemini 会话'
    Wait-Control $prompt
    # Gemini can keep /app until the first reply. Bind to the unique prompt until the URL settles.
    $topic=Get-Topic
    $deadline=(Get-Date).AddMinutes(12)
    $nextCheck=(Get-Date).AddMinutes(4)
    function Find-TopicLink {
        elements | Where-Object {
            $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Hyperlink' -and (Get-Field $_).Current.Value -ceq $topic
        }
    }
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
        elseif(((Get-Date)-$idleSince).TotalSeconds -gt 15){throw 'Rejected'}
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
    function Get-ImageMenus([switch]$Confirm){
        # A feedback button alone does not establish that the images are ready.
        $until=(Get-Date).AddSeconds(15)
        $ready=$false
        do {
            $all=Get-TaskControls
            $groups=@($all | Where-Object {$_.Current.AutomationId -like 'model-response-message-content*'})
            $busy=[bool]($all | Where-Object {$_.Current.Name -eq 'Stop response'})
            $menus=@()
            if($groups.Count -eq 1){$menus=@(elements $groups[0] | Where-Object {$_.Current.Name -eq 'More options'})}
            $counts="回复 $($groups.Count)，图片菜单 $($menus.Count)/3"
            if(!$busy -and $menus.Count -eq 3){
                if(!$Confirm -or $ready){return $menus}
                $ready=$true
            } else {
                $ready=$false
                $Confirm=$true
                if($busy){$counts+='，仍在生成'}
                Write-Stage $script:percent "正在核对第 $($i+1) 层（$counts）"
            }
            Start-Sleep -Milliseconds 500
        } while((Get-Date) -lt $until)
        throw "图层核对超时（第 $($i+1) 层，等待 15 秒，$counts）"
    }

    foreach($i in 0,1,2){
        if($i -eq 0){Write-Stage 45 '正在核对三张图层'}
        $options=Get-ImageMenus -Confirm:($i -eq 0)
        Write-Stage (55+15*$i) "正在下载第 $($i+1)/3 张图层"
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
        # The native modal can temporarily hide the web document from UI Automation.
        for($attempt=0;$attempt -lt 80;$attempt++){
            $dialogs=@(elements | Where-Object {$_.Current.Name -match '^blob:null/[a-f0-9-]+ — Gemini$' -and $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Window'})
            if($dialogs.Count -gt 1){throw 'Ambiguous save dialog'}
            if($dialogs.Count -eq 1 -and (elements $dialogs[0] | Where-Object {$_.Current.Name -eq '文件名：'})){break}
            Start-Sleep -Milliseconds 400
        }
        if($attempt -eq 80){if($invokeFailed){throw 'Download failed'};throw 'Missing save dialog'}
        $dialog=$dialogs[0]
        $field=Get-Field (Find-Control '文件名：' $dialog)
        $path=Join-Path $PSScriptRoot "layer-$i.bin"
        if(Test-Path $path){throw 'Output exists'}
        $field.SetValue($path)
        if($field.Current.Value -ne $path){throw 'Save path mismatch'}
        $save=Find-Control '保存' $dialog
        try {Invoke-Control $save} catch {$invokeFailed=$true}
        $length=0
        for($attempt=0;$attempt -lt 80;$attempt++){
            if($attempt % 15 -eq 0){Write-Stage $script:percent $script:note}
            Start-Sleep -Milliseconds 400
            $file=Get-Item -LiteralPath $path -ErrorAction SilentlyContinue
            if($file -and $length -gt 0 -and $file.Length -eq $length){break}
            if($file){$length=$file.Length}
        }
        if($attempt -eq 80){if($invokeFailed){throw 'Download failed'};throw 'Missing file'}
        Wait-Control $prompt
        if((Get-Topic) -cne $topic){throw 'Topic changed'}
    }
} catch {
    $line=$_.InvocationInfo.ScriptLineNumber
    $reason=switch -Wildcard ($_.Exception.Message){
        'Locked' {'Windows 已锁屏，请解锁后重试'}
        'Break reminder' {'Gemini 正在显示休息提醒，请检查桌面窗口'}
        '未识别到 Gemini 会话*' {"$script:note 时，$_，请检查窗口和对话框"}
        'Ambiguous document' {'检测到多个 Gemini 会话，已停止操作'}
        'New chat failed' {"$script:note 时，等待 Gemini 切换到新会话超时"}
        'Not new chat' {'Gemini 已离开新会话，任务未发送'}
        'Missing save dialog' {'未找到本次 Gemini 下载的保存窗口'}
        'Download failed' {"$script:note 失败，Gemini 下载操作未完成"}
        'Missing file' {"$script:note 超时，文件未保存完成"}
        'Prompt mismatch' {'Gemini 输入内容已变化，任务未发送，请检查草稿后再重试'}
        'Draft' {'Gemini 有未发送的草稿，已停止提交'}
        'Upload menu' {'找不到 Gemini 文件上传菜单'}
        'Expected one New chat*' {'无法定位 Gemini 新会话按钮'}
        'Missing *' {"缺少桌面控件（步骤 $line），请检查 Gemini 窗口"}
        'Signed out' {'Gemini 未登录，请登录后重试'}
        'Expected one Enter a prompt*' {'Gemini 输入框不可用，请检查登录和窗口状态'}
        'Busy' {'桌面有待发送内容或正在生成，请先处理当前对话'}
        'Topic changed' {'桌面对话已切换，已停止接收图片'}
        '图层核对超时*' {$_}
        'Timeout waiting*' {'生成超过 12 分钟，请检查 Gemini 回复后重试'}
        'Rejected' {'请检查 Gemini 的登录、网络和可用额度'}
        'Expected one Remove attachment*' {'图片附件状态异常，请清理 Gemini 当前草稿后重试'}
        'Expected one Chat*' {'请将 Gemini 切换到普通聊天并关闭其他对话窗口'}
        'Expected one Send message*' {'原图未能上传，请检查桌面网络和附件'}
        'Expected one Gemini window' {'请打开并登录一个 Gemini 桌面窗口'}
        default {"$script:note 时中断（步骤 $line），请检查桌面窗口和下载对话框"}
    }
    [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'failure'),$reason)
    exit 1
}
