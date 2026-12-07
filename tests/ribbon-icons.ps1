$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$root = Split-Path $PSScriptRoot
$sizes = @(32,40,48,56,64,72,80,96,112,128)
foreach ($palette in @('jade','ocean','graphite')) {
    foreach ($action in @('search','ai','settings')) {
        $path = Join-Path $root "dist/MailPilot/Desktop/icons/$palette-$action.ico"
        $bytes = [IO.File]::ReadAllBytes($path)
        if ([BitConverter]::ToUInt16($bytes,4) -ne $sizes.Count) { throw "Missing ICO frames in $path" }
        $widths = for ($i=0; $i -lt $sizes.Count; $i++) { $bytes[6+16*$i] }
        foreach ($size in $sizes) {
            if ($size -notin $widths) { throw "Missing $size pixel frame in $path" }
            $icon = [Drawing.Icon]::new($path,$size,$size)
            try {
                $bitmap = $icon.ToBitmap()
                try {
                    if ($bitmap.Width -ne $size -or $bitmap.Height -ne $size -or $bitmap.GetPixel(0,0).A -ne 0) {
                        throw "Invalid $size pixel bitmap in $path"
                    }
                } finally { $bitmap.Dispose() }
            } finally { $icon.Dispose() }
        }
    }
}
[xml]$manifest = Get-Content -Raw -Encoding utf8 (Join-Path $root 'web/MailPilot.xml')
$webSizes = @(16,20,24,32,40,48,64,80)
foreach ($control in $manifest.SelectNodes("//*[local-name()='Icon']")) {
    foreach ($size in $webSizes) {
        $image = $control.SelectSingleNode("*[@size='$size']")
        if (!$image) { throw "Missing $size pixel Ribbon icon in manifest" }
        $resources = $control.SelectSingleNode("ancestor::*[local-name()='VersionOverrides'][1]/*[local-name()='Resources']")
        $url = $resources.SelectSingleNode(".//*[@id='$($image.resid)']").DefaultValue
        $bitmap = [Drawing.Bitmap]::new((Join-Path $root ('docs/'+([uri]$url).Segments[-1])))
        try {
            if ($bitmap.Width -ne $size -or $bitmap.Height -ne $size) { throw "Invalid image $url" }
        } finally { $bitmap.Dispose() }
    }
}
'PASS 90 native Ribbon bitmaps and eight web image sizes in each command surface'
