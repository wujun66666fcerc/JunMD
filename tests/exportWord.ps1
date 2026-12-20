# Run with Windows PowerShell -STA on the private fixture from exportStress.mjs.
param([Parameter(Mandatory=$true)][string]$Directory)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $Directory).Path
$corpus = (Test-Path -LiteralPath (Join-Path $root 'reader\reading.json')) -and
    (Test-Path -LiteralPath (Join-Path $root 'review.docx'))
if (-not $corpus -and -not (Test-Path -LiteralPath (Join-Path $root 'work\workspace.json'))) {
    throw 'Expected an isolated exportStress or exportCorpus fixture.'
}
function Find-StationLabel($document, $match) {
    # Shapes can be enumerated in reverse page order and renamed on save.
    foreach ($group in $document.Shapes) {
        $items = $group.GroupItems
        for ($i = 1; $i -le $items.Count; $i++) {
            $item = $items.Item($i)
            if ($item.TextFrame.HasText -and $item.TextFrame.TextRange.Text -match $match) {
                return $item.TextFrame.TextRange
            }
        }
    }
    throw "Missing editable diagram label $match"
}
$word = New-Object -ComObject Word.Application
try {
    $word.Visible = $false
    $word.DisplayAlerts = 0
    $word.AutomationSecurity = 3
    $names = if ($corpus) { 'review.docx' } else { 'notes.docx','plain.docx' }
    foreach ($name in $names) {
        $file = Join-Path $root $name
        $doc = $word.Documents.Open($file,$false,$true,$false)
        try {
            $doc.Repaginate()
            Write-Output "$name Word $($word.Version) pages $($doc.ComputeStatistics(2)), math $($doc.OMaths.Count), tables $($doc.Tables.Count), groups $($doc.Shapes.Count), comments $($doc.Comments.Count)"
            if (!$corpus -and ($doc.OMaths.Count -ne 44 -or $doc.Tables.Count -ne 12 -or $doc.Shapes.Count -ne 3)) {
                throw 'Unexpected document structure'
            }
            $doc.ExportAsFixedFormat(($file + '.pdf'),17)
        } finally { $doc.Close([ref]0) }
    }
    if ($corpus) { return }
    $copy = Join-Path $root ("editing-" + [Guid]::NewGuid().ToString() + '.docx')
    Copy-Item -LiteralPath (Join-Path $root 'notes.docx') -Destination $copy
    $doc = $word.Documents.Open($copy,$false,$false,$false)
    try {
        $doc.Tables.Item(1).Cell(2,2).Range.Text = '15 km'
        $range = $doc.Content
        if (-not $range.Find.Execute('station1264')) { throw 'Code line not found' }
        $range.Text = 'code-revision'
        $doc.Comments.Item(1).Range.Text = 'comment-revision'
        $label = Find-StationLabel $doc 'LR00'
        $label.Text = 'LR99'
        $equation = $doc.OMaths.Item(3)
        $equation.Linearize()
        $equation.BuildUp()
        $doc.Save()
    } finally { $doc.Close([ref]0) }
    $doc = $word.Documents.Open($copy,$false,$true,$false)
    try {
        $null = Find-StationLabel $doc 'LR99'
        if ($doc.Comments.Count -ne 11 -or $doc.Comments.Item(1).Range.Text -notmatch 'comment-revision' -or
            $doc.Tables.Item(1).Cell(2,2).Range.Text -notmatch '15 km' -or
            $doc.Content.Text -notmatch 'code-revision' -or $doc.OMaths.Count -ne 44) {
            throw 'Round trip failed'
        }
        Write-Output 'PASS Word table, code, native equation, diagram label and comment edit, save and reopen'
    } finally { $doc.Close([ref]0) }
} finally {
    $word.Quit([ref]0)
    [void][Runtime.InteropServices.Marshal]::ReleaseComObject($word)
}
