# table-export: puts a table on the Windows clipboard, or saves it as a picture.
# Reads one JSON object (ASCII, non-ASCII characters as \uXXXX) from stdin:
#   { "mode": "image", "rows": [[...], ...], "align": ["left" | "center" | "right", ...] }  first row is the header
#     with "file": "<path>" the PNG is saved there and the clipboard is left alone
#   { "mode": "table", "html": "<table>...", "text": "TSV" }
#   { "mode": "text",  "text": "..." }
# Keep this file ASCII only: Windows PowerShell 5.1 reads scripts without a BOM as ANSI.
$ErrorActionPreference = 'Stop'

# WPF draws emoji in one color, so the common status symbols get theirs back here
$SymbolColors = @{
    '#1a7f37' = 0x2705, 0x2714, 0x1F7E2, 0x1F7E9
    '#cf222e' = 0x274C, 0x2716, 0x26D4, 0x1F534, 0x1F7E5, 0x2757, 0x1F6D1, 0x1F6AB
    '#d4a000' = 0x26A0, 0x1F7E1, 0x1F7E8, 0x2B50
    '#e36209' = 0x1F7E0, 0x1F7E7
    '#0969da' = 0x1F535, 0x1F7E6, 0x2139
    '#8250df' = 0x1F7E3, 0x1F7EA
}

function New-Brush([string]$Color) {
    $brush = New-Object System.Windows.Media.SolidColorBrush([System.Windows.Media.ColorConverter]::ConvertFromString($Color))
    $brush.Freeze()
    return $brush
}

function New-CellText([string]$Text, [string]$Align, [bool]$IsHeader) {
    # Variation selectors would draw as a gap
    $Text = $Text -replace '[\uFE0E\uFE0F]', ''
    $family = New-Object System.Windows.Media.FontFamily('Microsoft JhengHei UI, Segoe UI, Segoe UI Emoji, Segoe UI Symbol')
    $weight = if ($IsHeader) { [System.Windows.FontWeights]::Bold } else { [System.Windows.FontWeights]::Normal }
    $face = New-Object System.Windows.Media.Typeface($family, [System.Windows.FontStyles]::Normal, $weight, [System.Windows.FontStretches]::Normal)
    $cell = New-Object System.Windows.Media.FormattedText($Text, [System.Globalization.CultureInfo]::GetCultureInfo('zh-TW'), [System.Windows.FlowDirection]::LeftToRight, $face, 14, $script:Ink)
    $cell.TextAlignment = switch ($Align) { 'center' { 'Center' } 'right' { 'Right' } default { 'Left' } }
    # Break a long word instead of cutting it off with an ellipsis
    $cell.Trimming = [System.Windows.TextTrimming]::None
    foreach ($color in $SymbolColors.Keys) {
        foreach ($code in $SymbolColors[$color]) {
            $symbol = [char]::ConvertFromUtf32($code)
            $at = $Text.IndexOf($symbol, [StringComparison]::Ordinal)
            while ($at -ge 0) {
                $cell.SetForegroundBrush((New-Brush $color), $at, $symbol.Length)
                $at = $Text.IndexOf($symbol, $at + $symbol.Length, [StringComparison]::Ordinal)
            }
        }
    }
    return $cell
}

# Draws the table on white and returns it as a PNG stream
function New-TablePng($Rows, $Align) {
    $scale = 2      # drawn at 2x so the picture stays sharp
    $padX = 12
    $padY = 7
    $margin = 12
    $maxCell = 420  # wider cells wrap
    $maxSide = 16000

    $script:Ink = New-Brush '#1f2328'
    $border = New-Object System.Windows.Media.Pen((New-Brush '#d0d7de'), 1)
    $columns = $Align.Count

    # Measure
    $widths = New-Object 'double[]' $columns
    $heights = New-Object 'double[]' $Rows.Count
    $cells = New-Object 'object[,]' $Rows.Count, $columns
    for ($r = 0; $r -lt $Rows.Count; $r++) {
        for ($c = 0; $c -lt $columns; $c++) {
            $cell = New-CellText $Rows[$r][$c] $Align[$c] ($r -eq 0)
            $cell.MaxTextWidth = $maxCell
            $cells[$r, $c] = $cell
            $widths[$c] = [Math]::Max($widths[$c], [Math]::Min($maxCell, [Math]::Ceiling($cell.WidthIncludingTrailingWhitespace) + 1))
            $heights[$r] = [Math]::Max($heights[$r], [Math]::Ceiling($cell.Height))
        }
    }
    $tableWidth = ($widths | Measure-Object -Sum).Sum + 2 * $padX * $columns
    $tableHeight = ($heights | Measure-Object -Sum).Sum + 2 * $padY * $Rows.Count
    $width = $tableWidth + 2 * $margin
    $height = $tableHeight + 2 * $margin
    if ($width * $scale -gt $maxSide -or $height * $scale -gt $maxSide) {
        throw "Table is too large for an image ($($width * $scale) x $($height * $scale) px)"
    }

    # Draw
    $visual = New-Object System.Windows.Media.DrawingVisual
    $dc = $visual.RenderOpen()
    $dc.DrawRectangle([System.Windows.Media.Brushes]::White, $null, (New-Object System.Windows.Rect(0, 0, $width, $height)))
    $dc.DrawRectangle((New-Brush '#f3f4f6'), $null, (New-Object System.Windows.Rect($margin, $margin, $tableWidth, ($heights[0] + 2 * $padY))))
    $right = $margin + $tableWidth
    $bottom = $margin + $tableHeight
    $y = $margin
    for ($r = 0; $r -lt $Rows.Count; $r++) {
        $dc.DrawLine($border, (New-Object System.Windows.Point($margin, $y)), (New-Object System.Windows.Point($right, $y)))
        $x = $margin
        for ($c = 0; $c -lt $columns; $c++) {
            $cell = $cells[$r, $c]
            $cell.MaxTextWidth = $widths[$c]
            $top = $y + $padY + ($heights[$r] - $cell.Height) / 2
            $dc.DrawText($cell, (New-Object System.Windows.Point(($x + $padX), $top)))
            $x += $widths[$c] + 2 * $padX
        }
        $y += $heights[$r] + 2 * $padY
    }
    $dc.DrawLine($border, (New-Object System.Windows.Point($margin, $bottom)), (New-Object System.Windows.Point($right, $bottom)))
    $x = $margin
    for ($c = 0; $c -le $columns; $c++) {
        $dc.DrawLine($border, (New-Object System.Windows.Point($x, $margin)), (New-Object System.Windows.Point($x, $bottom)))
        if ($c -lt $columns) { $x += $widths[$c] + 2 * $padX }
    }
    $dc.Close()

    $target = New-Object System.Windows.Media.Imaging.RenderTargetBitmap(($width * $scale), ($height * $scale), (96 * $scale), (96 * $scale), [System.Windows.Media.PixelFormats]::Pbgra32)
    $target.Render($visual)
    # Drop the alpha channel: some apps paste transparent pictures on black
    $opaque = New-Object System.Windows.Media.Imaging.FormatConvertedBitmap($target, [System.Windows.Media.PixelFormats]::Bgr24, $null, 0)
    $encoder = New-Object System.Windows.Media.Imaging.PngBitmapEncoder
    $encoder.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($opaque))
    $png = New-Object System.IO.MemoryStream
    $encoder.Save($png)
    # The comma keeps PowerShell from unrolling the result
    return , $png
}

# The CF_HTML clipboard format: a header with UTF-8 byte offsets, then the page
function New-HtmlStream([string]$Fragment) {
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    $header = "Version:0.9`r`nStartHTML:{0:D10}`r`nEndHTML:{1:D10}`r`nStartFragment:{2:D10}`r`nEndFragment:{3:D10}`r`n"
    $before = "<html><body>`r`n<!--StartFragment-->"
    $after = "<!--EndFragment-->`r`n</body></html>"
    $start = ($header -f 0, 0, 0, 0).Length
    $from = $start + $before.Length
    $to = $from + $utf8.GetByteCount($Fragment)
    $all = ($header -f $start, ($to + $after.Length), $from, $to) + $before + $Fragment + $after
    return , (New-Object System.IO.MemoryStream(, $utf8.GetBytes($all)))
}

try {
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
    Add-Type -AssemblyName System.Drawing
    Add-Type -AssemblyName System.Windows.Forms
    $payload = [Console]::In.ReadToEnd() | ConvertFrom-Json
    $data = New-Object System.Windows.Forms.DataObject

    switch ($payload.mode) {
        'image' {
            Add-Type -AssemblyName PresentationCore, WindowsBase
            $png = New-TablePng @($payload.rows) @($payload.align)
            if ($payload.file) {
                [System.IO.File]::WriteAllBytes($payload.file, $png.ToArray())
                exit 0
            }
            # Both formats: "PNG" for apps that read it, a bitmap for the rest
            $data.SetData('PNG', $false, $png)
            $data.SetImage([System.Drawing.Image]::FromStream((New-Object System.IO.MemoryStream(, $png.ToArray()))))
        }
        'table' {
            $data.SetData([System.Windows.Forms.DataFormats]::Html, $false, (New-HtmlStream $payload.html))
            $data.SetText($payload.text, [System.Windows.Forms.TextDataFormat]::UnicodeText)
        }
        'text' {
            $data.SetText($payload.text, [System.Windows.Forms.TextDataFormat]::UnicodeText)
        }
        default { throw "Unknown mode: $($payload.mode)" }
    }
    # Stays after this process exits; retries while another app holds the clipboard
    [System.Windows.Forms.Clipboard]::SetDataObject($data, $true, 10, 100)
    exit 0
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
