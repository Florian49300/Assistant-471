"""Génère fiche-mensuelle-exemple-fictive.ods et .xls (montants inventés).
Le .xls (feuille « FICHE MENSUELLE », titre « JUIN 26 ») contient des formules et une journée en erreur (le 12).
Usage : pip install odfpy ; LibreOffice installé ; python generer-fiche-mensuelle-fictive.py"""
import os
import subprocess
import tempfile
from odf.opendocument import OpenDocumentSpreadsheet
from odf.table import Table, TableRow, TableCell, CoveredTableCell
from odf.text import P

JOURS = {1: (300, 100, 0, 40, 60, 300), 2: (120.5, 0, 24, 0, 0, 144.5), 5: (95.25, 63.25, 37, 18.5, 24.5, 152.5), 30: (200, 0, 0, 0, 0, 200)}


def cellule(v):
    if v is None:
        return TableCell()
    if isinstance(v, str) and v.startswith('of:'):
        return TableCell(formula=v, valuetype='float', value=0)
    if isinstance(v, str):
        c = TableCell(valuetype='string'); c.addElement(P(text=v)); return c
    c = TableCell(valuetype='float', value=v); c.addElement(P(text=str(v).replace('.', ','))); return c


def ligne(table, vals):
    r = TableRow()
    for v in vals:
        r.addElement(cellule(v))
    r.addElement(TableCell(numbercolumnsrepeated=1000))
    table.addElement(r)


def classeur(feuille, titre, formules):
    doc = OpenDocumentSpreadsheet()
    j = Table(name='1er'); ligne(j, [None, 'fiche journalière du LUNDI 1 JUIN 2026']); doc.spreadsheet.addElement(j)
    t = Table(name=feuille)
    r = TableRow(); r.addElement(TableCell())
    c = TableCell(numbercolumnsspanned=7, numberrowsspanned=1, valuetype='string'); c.addElement(P(text='SALON FICTIF FICHE MENSUELLE du MOIS ' + titre)); r.addElement(c)
    r.addElement(CoveredTableCell(numbercolumnsrepeated=6)); t.addElement(r)
    ligne(t, [None, 'PRESTATIONS'])
    ligne(t, [None, 'VALÉRIE', 'CÉLINE', 'VENTES', 'TOTAL', 'ESPÈCES', 'CHÈQUES', 'C.B.', 'observations'])
    tot = [0] * 7
    for d in range(1, 32):
        v = JOURS.get(d, (0,) * 6)
        vals = [v[0], v[1], v[2], sum(v[:3]), *v[3:]]
        tot = [a + b for a, b in zip(tot, vals)]
        if formules:
            vals[3] = f'of:=SUM([.B{d + 3}:.D{d + 3}])'
            if d == 12:
                vals = ['of:=1/0'] * 7
        ligne(t, ['1er' if d == 1 else d, *vals])
    ligne(t, ['TOTAL', *tot])
    t.addElement(TableRow(numberrowsrepeated=1048000))
    doc.spreadsheet.addElement(t)
    return doc


ICI = os.path.dirname(os.path.abspath(__file__))
classeur('FICHE_MENSUELLE', 'JUIN 2026', False).save(os.path.join(ICI, 'fiche-mensuelle-exemple-fictive.ods'))
with tempfile.TemporaryDirectory() as tmp:
    source = os.path.join(tmp, 'fiche-mensuelle-exemple-fictive.ods')
    classeur('FICHE MENSUELLE', 'JUIN 26', True).save(source)
    subprocess.run(['soffice', '--headless', '--convert-to', 'xls:MS Excel 97', '--outdir', ICI, source], check=True)
