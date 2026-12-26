param(
    [Parameter(Mandatory = $true)]
    [string]$Version,

    [ValidateSet('x64', 'arm64')]
    [string]$Arch = 'x64',

    [string]$UnpackedDir = '',
    [string]$OutDir = 'dist/store',
    [string]$Executable = 'OX Music.exe',
    [string]$ExpectedPackageFamilyName = 'OXMusic.OXMusic_7f0hxzhn0h7d4',
    [string]$SelfSignPfx = '',
    [string]$SelfSignPassword = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if ($Version -notmatch '^\d+\.\d+\.\d+\.\d+$') {
    throw "MSIX Version must be 4-part numeric (Major.Minor.Build.Revision). Got: '$Version'"
}

$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot '..')
if ([string]::IsNullOrWhiteSpace($UnpackedDir)) {
    $FolderName = if ($Arch -eq 'arm64') { 'win-arm64-unpacked' } else { 'win-unpacked' }
    $UnpackedDir = Join-Path $RepoRoot "dist/$FolderName"
}

$TemplatePath = Join-Path $RepoRoot 'store/AppxManifest.xml.template'
$AssetsSrcDir = Join-Path $RepoRoot 'assets/msix'
$OutDirFull = if ([System.IO.Path]::IsPathRooted($OutDir)) { $OutDir } else { Join-Path $RepoRoot $OutDir }

if (-not (Test-Path $UnpackedDir)) {
    throw "Unpacked app directory not found: $UnpackedDir"
}
if (-not (Test-Path (Join-Path $UnpackedDir $Executable))) {
    throw "Executable '$Executable' not found in: $UnpackedDir"
}
if (-not (Test-Path $TemplatePath)) {
    throw "Manifest template not found: $TemplatePath"
}
if (-not (Test-Path $AssetsSrcDir)) {
    throw "MSIX assets directory not found: $AssetsSrcDir"
}

function Find-WindowsSdkTool([string]$ToolName, [string]$PreferredArch = 'x64') {
    $KitsBin = 'C:\Program Files (x86)\Windows Kits\10\bin'
    if (Test-Path $KitsBin) {
        $Candidates = Get-ChildItem -Path $KitsBin -Directory |
            Where-Object { $_.Name -match '^\d+\.\d+\.\d+\.\d+$' } |
            Sort-Object { [version]$_.Name } -Descending |
            ForEach-Object { Join-Path $_.FullName "$PreferredArch\$ToolName" } |
            Where-Object { Test-Path $_ }
        if ($Candidates) {
            return @($Candidates)[0]
        }
    }
    $Cmd = Get-Command $ToolName -ErrorAction SilentlyContinue
    if ($Cmd) {
        return $Cmd.Source
    }
    throw "$ToolName not found in Windows SDK ($KitsBin) or PATH."
}

$MakeAppx = Find-WindowsSdkTool 'makeappx.exe'
$MakePri = Find-WindowsSdkTool 'makepri.exe'
$StagingDir = Join-Path $RepoRoot "dist/.msix-staging-$Arch"
$PriTempDir = Join-Path $RepoRoot "dist/.msix-pri-$Arch"
if (Test-Path $StagingDir) {
    Remove-Item -Recurse -Force $StagingDir
}
if (Test-Path $PriTempDir) {
    Remove-Item -Recurse -Force $PriTempDir
}
New-Item -ItemType Directory -Path $StagingDir -Force | Out-Null
New-Item -ItemType Directory -Path $PriTempDir -Force | Out-Null
New-Item -ItemType Directory -Path $OutDirFull -Force | Out-Null

try {
    Copy-Item -Path (Join-Path $UnpackedDir '*') -Destination $StagingDir -Recurse -Force

    $StagingAssets = Join-Path $StagingDir 'Assets'
    New-Item -ItemType Directory -Path $StagingAssets -Force | Out-Null
    Copy-Item -Path (Join-Path $AssetsSrcDir '*.png') -Destination $StagingAssets -Force

    $RequiredAssets = @(
        'StoreLogo.png',
        'Square44x44Logo.png',
        'Square150x150Logo.png',
        'Wide310x150Logo.png'
    )
    foreach ($Asset in $RequiredAssets) {
        if (-not (Test-Path (Join-Path $StagingAssets $Asset))) {
            throw "Required Store asset missing after copy: $Asset"
        }
    }

    $Manifest = Get-Content -Path $TemplatePath -Raw -Encoding UTF8
    $Manifest = $Manifest.Replace('{{VERSION}}', $Version)
    $Manifest = $Manifest.Replace('{{ARCH}}', $Arch)
    $Manifest = $Manifest.Replace('{{EXECUTABLE}}', $Executable)

    if ($Manifest -match '\{\{[^}]+\}\}') {
        throw "Unresolved placeholder left in AppxManifest.xml"
    }

    $ManifestOut = Join-Path $StagingDir 'AppxManifest.xml'
    $Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($ManifestOut, $Manifest, $Utf8NoBom)

    function Get-PackageFamilyName([string]$IdentityName, [string]$Publisher) {
        $Alphabet = '0123456789abcdefghjkmnpqrstvwxyz'
        $Bytes = [System.Text.Encoding]::Unicode.GetBytes($Publisher)
        $Sha = [System.Security.Cryptography.SHA256]::Create()
        try {
            $Hash = $Sha.ComputeHash($Bytes)
        } finally {
            $Sha.Dispose()
        }
        $Bits = (($Hash[0..7] | ForEach-Object { [Convert]::ToString([int]$_, 2).PadLeft(8, '0') }) -join '') + '0'
        $PublisherId = ''
        for ($i = 0; $i -lt 65; $i += 5) {
            $Chunk = [Convert]::ToInt32($Bits.Substring($i, 5), 2)
            $PublisherId += $Alphabet[$Chunk]
        }
        return "${IdentityName}_${PublisherId}"
    }

    [xml]$ManifestXml = $Manifest
    $IdentityName = $ManifestXml.Package.Identity.Name
    $IdentityVersion = $ManifestXml.Package.Identity.Version
    $IdentityArch = $ManifestXml.Package.Identity.ProcessorArchitecture
    $IdentityPublisher = $ManifestXml.Package.Identity.Publisher
    $PublisherDisplayName = $ManifestXml.Package.Properties.PublisherDisplayName
    $ComputedPfn = Get-PackageFamilyName -IdentityName $IdentityName -Publisher $IdentityPublisher
    $PublisherId = $ComputedPfn.Split('_')[-1]
    $ComputedFullName = "${IdentityName}_${IdentityVersion}_${IdentityArch}__${PublisherId}"

    Write-Host "Manifest Identity Name:         $IdentityName"
    Write-Host "Manifest Version:               $IdentityVersion"
    Write-Host "Manifest Architecture:          $IdentityArch"
    Write-Host "Manifest Publisher:             $IdentityPublisher"
    Write-Host "Manifest PublisherDisplayName:  $PublisherDisplayName"
    Write-Host "Computed Package Family Name:   $ComputedPfn"
    Write-Host "Computed Package Full Name:     $ComputedFullName"

    if ($IdentityVersion -cne $Version) {
        throw "Manifest Version mismatch! Got '$IdentityVersion', expected '$Version'."
    }
    if ($IdentityArch -cne $Arch) {
        throw "Manifest Architecture mismatch! Got '$IdentityArch', expected '$Arch'."
    }
    if (-not [string]::IsNullOrWhiteSpace($ExpectedPackageFamilyName) -and $ComputedPfn -cne $ExpectedPackageFamilyName) {
        throw "Package Family Name mismatch! Computed '$ComputedPfn' from Publisher '$IdentityPublisher', expected '$ExpectedPackageFamilyName'. Update store/AppxManifest.xml.template with the exact Publisher string from Partner Center Product Identity."
    }

    # Index only Assets\ so targetsize/unplated icon qualifiers resolve cleanly without scanning Electron binaries.
    $PriAssets = Join-Path $PriTempDir 'Assets'
    New-Item -ItemType Directory -Path $PriAssets -Force | Out-Null
    Copy-Item -Path (Join-Path $StagingAssets '*.png') -Destination $PriAssets -Force
    $PriConfig = Join-Path $PriTempDir 'priconfig.xml'
    $ResourcesPri = Join-Path $StagingDir 'resources.pri'

    Write-Host "Indexing Store assets using: $MakePri"
    & $MakePri createconfig /cf $PriConfig /dq en-us /pv 10.0 /o
    if ($LASTEXITCODE -ne 0) {
        throw "makepri.exe createconfig failed with exit code $LASTEXITCODE"
    }
    & $MakePri new /pr $PriTempDir /cf $PriConfig /of $ResourcesPri /in 'OXMusic.OXMusic' /o
    if ($LASTEXITCODE -ne 0) {
        throw "makepri.exe new failed with exit code $LASTEXITCODE"
    }

    $OutputMsix = Join-Path $OutDirFull "OX-Music-$Version-$Arch.msix"
    if (Test-Path $OutputMsix) {
        Remove-Item -Force $OutputMsix
    }

    Write-Host "Packing MSIX using: $MakeAppx"
    & $MakeAppx pack /o /d $StagingDir /p $OutputMsix /v
    if ($LASTEXITCODE -ne 0) {
        throw "MakeAppx.exe failed with exit code $LASTEXITCODE"
    }

    if (-not [string]::IsNullOrWhiteSpace($SelfSignPfx)) {
        $SignTool = Find-WindowsSdkTool 'signtool.exe'
        $SignArgs = @('sign', '/fd', 'SHA256', '/f', $SelfSignPfx)
        if (-not [string]::IsNullOrWhiteSpace($SelfSignPassword)) {
            $SignArgs += @('/p', $SelfSignPassword)
        }
        $SignArgs += $OutputMsix
        Write-Host "Signing MSIX for local sideload testing using: $SignTool"
        & $SignTool @SignArgs
        if ($LASTEXITCODE -ne 0) {
            throw "SignTool.exe failed with exit code $LASTEXITCODE"
        }
    } else {
        Write-Host "MSIX left unsigned intentionally for Microsoft Partner Center upload."
    }

    $Hash = (Get-FileHash -Path $OutputMsix -Algorithm SHA256).Hash
    Write-Host "Created: $OutputMsix"
    Write-Host "SHA256:  $Hash"
} finally {
    if (Test-Path $StagingDir) {
        Remove-Item -Recurse -Force $StagingDir
    }
    if (Test-Path $PriTempDir) {
        Remove-Item -Recurse -Force $PriTempDir
    }
}
