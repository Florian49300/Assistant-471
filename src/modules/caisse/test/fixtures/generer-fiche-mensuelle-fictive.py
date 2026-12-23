"""Génère fiche-mensuelle-exemple-fictive.ods (montants inventés). Usage : pip install odfpy ; python generer-fiche-mensuelle-fictive.py"""
import os
from odf.opendocument import OpenDocumentSpreadsheet
from odf.table import Table, TableRow, TableCell, CoveredTableCell
from odf.text import P

JOURS = {1: (300, 100, 0, 40, 60, 300), 2: (120.5, 0, 24, 0, 0, 144.5), 5: (95.25, 63.25, 37, 18.5, 24.5, 152.5), 30: (200, 0, 0, 0, 0, 200)}


def cellule(v):
    if v is None:
        return TableCell()
    if isinstance(v, str):
        c = TableCell(valuetype='string'); c.addElement(P(text=v)); return c
    c = TableCell(valuetype='float', value=v); c.addElement(P(text=str(v).replace('.', ','))); return c


def ligne(table, vals):
    r = TableRow()
    for v in vals:
        r.addElement(cellule(v))
    r.addElement(TableCell(numbercolumnsrepeated=1000))
    table.addElement(r)


doc = OpenDocumentSpreadsheet()
j = Table(name='1er'); ligne(j, [None, 'fiche journalière du LUNDI 1 JUIN 2026']); doc.spreadsheet.addElement(j)
t = Table(name='FICHE_MENSUELLE')
r = TableRow(); r.addElement(TableCell())
c = TableCell(numbercolumnsspanned=7, numberrowsspanned=1, valuetype='string'); c.addElement(P(text='SALON FICTIF FICHE MENSUELLE du MOIS JUIN 2026')); r.addElement(c)
r.addElement(CoveredTableCell(numbercolumnsrepeated=6)); t.addElement(r)
ligne(t, [None, 'PRESTATIONS'])
ligne(t, [None, 'VALÉRIE', 'CÉLINE', 'VENTES', 'TOTAL', 'ESPÈCES', 'CHÈQUES', 'C.B.', 'observations'])
tot = [0] * 7
for d in range(1, 32):
    v = JOURS.get(d, (0,) * 6)
    vals = [v[0], v[1], v[2], sum(v[:3]), *v[3:]]
    tot = [a + b for a, b in zip(tot, vals)]
    ligne(t, ['1er' if d == 1 else d, *vals])
ligne(t, ['TOTAL', *tot])
t.addElement(TableRow(numberrowsrepeated=1048000))
doc.spreadsheet.addElement(t)
doc.save(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fiche-mensuelle-exemple-fictive.ods'))
