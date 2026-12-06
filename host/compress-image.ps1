$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Drawing
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
$bytes = [Convert]::FromBase64String($request.base64)
$maxDim = if ($request.maxDim) { [int]$request.maxDim } else { 768 }
$quality = if ($request.quality) { [long]$request.quality } else { 86 }
$inMs = New-Object System.IO.MemoryStream(,$bytes)
try {
    $img = [System.Drawing.Image]::FromStream($inMs)
    try {
        $scale = [Math]::Min(1.0, [double]$maxDim / [Math]::Max($img.Width, $img.Height))
        $w = [Math]::Max(1, [int][Math]::Round($img.Width * $scale))
        $h = [Math]::Max(1, [int][Math]::Round($img.Height * $scale))
        $bmp = New-Object System.Drawing.Bitmap($w, $h)
        try {
            $g = [System.Drawing.Graphics]::FromImage($bmp)
            try {
                $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
                $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
                $g.DrawImage($img, 0, 0, $w, $h)
            } finally { $g.Dispose() }
            $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
            $ep = New-Object System.Drawing.Imaging.EncoderParameters(1)
            $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, $quality)
            $outMs = New-Object System.IO.MemoryStream
            try {
                $bmp.Save($outMs, $codec, $ep)
                $outB64 = [Convert]::ToBase64String($outMs.ToArray())
                [Console]::Write((@{ mimeType='image/jpeg'; data=$outB64; width=$w; height=$h } | ConvertTo-Json -Compress))
            } finally { $outMs.Dispose() }
        } finally { $bmp.Dispose() }
    } finally { $img.Dispose() }
} finally { $inMs.Dispose() }
