# Run from the repository root in PowerShell 7. Keep data/gemini private on the canvas host.
param([Parameter(Mandatory)][ipaddress]$Listen, [Parameter(Mandatory)][ipaddress]$Backend)
$ErrorActionPreference='Stop'
$bridge=Join-Path $env:LOCALAPPDATA 'infinite-canvas/gemini'
$client=Join-Path (Get-Location) 'data/gemini'
New-Item -ItemType Directory -Force -Path $bridge,$client | Out-Null
function New-BridgeCertificate($name,$folder) {
    $key=Join-Path $folder "$name.key"
    $crt=Join-Path $folder "$name.crt"
    if(Test-Path $key){if(!(Test-Path $crt)){throw "Missing $crt"};return}
    if(Test-Path $crt){throw "Missing $key"}
    $ec=[Security.Cryptography.ECDsa]::Create([Security.Cryptography.ECCurve+NamedCurves]::nistP256)
    $request=[Security.Cryptography.X509Certificates.CertificateRequest]::new("CN=canvas-$name",$ec,[Security.Cryptography.HashAlgorithmName]::SHA256)
    if($name -eq 'server'){
        $san=[Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
        $san.AddIpAddress($Listen)
        $request.CertificateExtensions.Add($san.Build())
    }
    $cert=$request.CreateSelfSigned([datetimeoffset]::Now.AddMinutes(-5),[datetimeoffset]::Now.AddYears(2))
    [IO.File]::WriteAllText($key,$ec.ExportPkcs8PrivateKeyPem())
    [IO.File]::WriteAllText($crt,$cert.ExportCertificatePem())
    $cert.Dispose()
    $ec.Dispose()
}
New-BridgeCertificate server $bridge
New-BridgeCertificate client $client
Copy-Item "$bridge/server.crt" $client
Copy-Item "$client/client.crt" $bridge
$exe=Join-Path $bridge 'gemini-bridge.exe'
go build -ldflags '-H=windowsgui' -o $exe ./cmd/gemini-bridge
if($LASTEXITCODE){throw 'Bridge build failed'}
$scriptPath=(Resolve-Path 'service/gemini_desktop.ps1').Path
[IO.File]::WriteAllText("$bridge/gemini_desktop.ps1",[IO.File]::ReadAllText($scriptPath),[Text.UTF8Encoding]::new($true))
$arguments='-listen {0} -backend {1} -shell "{2}"' -f $Listen,$Backend,(Join-Path $PSHOME 'pwsh.exe')
$startup=[Environment]::GetFolderPath('Startup')
$shortcut=(New-Object -ComObject WScript.Shell).CreateShortcut("$startup/Canvas Gemini Bridge.lnk")
$shortcut.TargetPath=$exe
$shortcut.Arguments=$arguments
$shortcut.WorkingDirectory=$bridge
$shortcut.Save()
Start-Process -WindowStyle Hidden -FilePath $exe -ArgumentList $arguments -WorkingDirectory $bridge
