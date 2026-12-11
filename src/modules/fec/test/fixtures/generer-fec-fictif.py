# Génère un FEC FICTIF (noms inventés) couvrant chaque contrôle de l'Analyse du FEC.
H="JournalCode\tJournalLib\tEcritureNum\tEcritureDate\tCompteNum\tCompteLib\tCompAuxNum\tCompAuxLib\tPieceRef\tPieceDate\tEcritureLib\tDebit\tCredit\tEcritureLet\tDateLet\tValidDate\tMontantdevise\tIdevise"
L=[H]
jl={'AN':'A NOUVEAUX','HA':'ACHATS','VT':'VENTES','BQ':'BANQUE','OD':'OPERATIONS DIVERSES'}
n={}
def e(j,date,piece,lib,lignes):
    n[j]=n.get(j,0)+1
    for (c,cl,aux,auxl,d,cr,let) in lignes:
        L.append("\t".join([j,jl[j],f"{j}{n[j]:04d}",date,c,cl,aux,auxl,piece,date,lib,d,cr,let,date if let else "",date,"",""]))
def l(c,cl,d="0,00",cr="0,00",aux="",auxl="",let=""): return (c,cl,aux,auxl,d,cr,let)
# À-nouveaux
e('AN','20260101','AN','A-nouveaux',[l('411000','Clients','1 000,00',aux='CLIENTA',auxl='CLIENT ALPHA'),l('215400','Matériel industriel','5 000,00'),l('512000','Banque','10 000,00'),
  l('281540','Amort. matériel',cr='1 000,00'),l('101000','Capital',cr='14 000,00'),l('110000','Report à nouveau',cr='1 000,00')])
# 1. Ordinateur en petit équipement (immo) + doublon (même pièce, même montant)
for d in ('20260210','20260215'):
    e('HA',d,'F100','Ordinateur portable Pro 14',[l('606300','Petit équipement','1 200,00'),l('445660','TVA déductible 20 %','240,00'),l('401000','Fournisseurs',cr='1 440,00',aux='BUREAUTIC',auxl='BUREAUTIC SARL')])
# 2. Assurance avec TVA
e('HA','20260301','AS1','Assurance multirisque',[l('616000','Assurances','100,00'),l('445660','TVA déductible 20 %','20,00'),l('401000','Fournisseurs',cr='120,00',aux='ASSURPLUS',auxl='ASSURPLUS')])
# 3. Loyer en honoraires
e('HA','20260305','LOY3','Loyer bureau mars',[l('622600','Honoraires','500,00'),l('445660','TVA déductible 20 %','100,00'),l('401000','Fournisseurs',cr='600,00',aux='SCIMUR',auxl='SCI DU MUR')])
# 4. Taux incohérent (15 %)
e('HA','20260310','EL4','EDF mars',[l('606100','Electricité','100,00'),l('445660','TVA déductible 20 %','15,00'),l('401000','Fournisseurs',cr='115,00',aux='ENERGIE',auxl='ENERGIE PLUS')])
# 5. Carburant à 80 % : 15,38 % accepté
e('HA','20260312','CA5','Gazole',[l('606100','Carburant gazole','104,00'),l('445660','TVA déductible 20 %','16,00'),l('401000','Fournisseurs',cr='120,00',aux='STATION',auxl='STATION DU LAC')])
# 6. TVA en banque sans facture
e('BQ','20260320','','Restaurant client',[l('625700','Réceptions','50,00'),l('445660','TVA déductible 20 %','10,00'),l('512000','Banque',cr='60,00')])
# 7. Compte d'attente non soldé
e('BQ','20260325','','Virement inconnu',[l('471000','Compte d attente','300,00'),l('512000','Banque',cr='300,00')])
# 8. Associé débiteur
e('BQ','20260401','','Retrait associé',[l('455000','Compte courant associé','2 000,00'),l('512000','Banque',cr='2 000,00')])
# 9. Caisse créditrice
e('OD','20260402','C9','Achat fournitures espèces',[l('606400','Fournitures administratives','50,00'),l('530000','Caisse',cr='50,00')])
# 10. Cession sans sortie du bien
e('OD','20260415','CES','Prix de cession machine',[l('512000','Banque','800,00'),l('775000','Produits des cessions',cr='800,00')])
# 11. Ventes : une facture lettrée et réglée, une facture ancienne non lettrée
e('VT','20260505','V1','Facture V1',[l('411000','Clients','240,00',aux='CLIENTC',auxl='CLIENT CHARLIE',let='A'),l('706000','Prestations',cr='200,00'),l('445710','TVA collectée 20 %',cr='40,00')])
e('BQ','20260520','','Règlement V1',[l('512000','Banque','240,00'),l('411000','Clients',cr='240,00',aux='CLIENTC',auxl='CLIENT CHARLIE',let='A')])
e('VT','20260506','V2','Facture V2',[l('411000','Clients','120,00',aux='CLIENTB',auxl='CLIENT BRAVO'),l('706000','Prestations',cr='100,00'),l('445710','TVA collectée 20 %',cr='20,00')])
# 12. Dernière écriture de l'exercice (fin de période) : sans anomalie
e('VT','20261231','V3','Facture V3',[l('411000','Clients','1 200,00',aux='CLIENTD',auxl='CLIENT DELTA'),l('706000','Prestations',cr='1 000,00'),l('445710','TVA collectée 20 %',cr='200,00')])
open('src/modules/fec/test/fixtures/fec-exemple-fictif.txt','wb').write(("\r\n".join(L)+"\r\n").encode('cp1252'))
