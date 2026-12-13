from math import atan2, cos, degrees, hypot, pi, sin


def product():
    objects = []
    black = '#191A1C'
    rubber = '#27272A'
    silver = '#DADDE1'
    white = '#FDFBF6'
    clear = '#F9FDFF'
    blue = '#298BC1'
    aqua = '#72BDE3'
    gold = '#E9BE81'

    def add(name, material, color, position, shape, **fields):
        objects.append(dict(name=f'{name} {len(objects):03}', material=material,
                            color=color, position=list(position), shape=shape, **fields))

    def box(name, position, size, bevel=.07, material='metal', color=black, rotation=(0, 0, 0)):
        add(name, material, color, position, 'box', size=list(size), bevel=bevel, rotation=list(rotation))

    def wire(name, points, radius=.115, material='metal', color=black, position=(0, 0, 0), rotation=(0, 0, 0)):
        add(name, material, color, position, 'tube', points=list(map(list, points)), radius=radius, rotation=list(rotation))

    def lathe(name, position, profile, material, color, rotation=(0, 0, 0)):
        add(name, material, color, position, 'lathe', profile=list(map(list, profile)), rotation=list(rotation))

    def oval(name, position, size, material='steel', color=silver, rotation=(0, 0, 0)):
        add(name, material, color, position, 'sphere', size=list(size), rotation=list(rotation))

    def ring(name, position, radius, gauge, material, color, rotation=(0, 0, 0)):
        points = [(radius*cos(pi*step/36), radius*sin(pi*step/36), 0) for step in range(72)]
        wire(name, points + [points[0]], gauge, material, color, position, rotation)

    def frame(name, center, width, depth, height, thickness, material='metal', color=black):
        across, back, level = center
        for side in (-1, 1):
            box(name, (across, back + side*(depth-thickness)/2, level), (width, thickness, height),
                thickness*.42, material, color)
            box(name, (across + side*(width-thickness)/2, back, level), (thickness, depth-2*thickness, height),
                thickness*.42, material, color)

    box('Drain pan', (0, 0, 4.65), (34, 46, .58), .26, 'plastic', black)
    frame('Splash lip', (0, 0, 5.12), 34, 46, .68, .34, 'plastic')
    frame('Basket collar', (0, 0, 14.4), 34, 46, 1.55, .31)
    frame('Basket waist', (0, 0, 9.4), 34, 46, .28, .27)
    for side in (-1, 1):
        for end in (-1, 1):
            across, back = side*15, end*21
            box('Non-slip pad', (across, back, .21), (2.9, 3.15, .42), .19, 'plastic', rubber)
            box('Raised foot', (across, back, 2.38), (3.1, 3.44, 4.1), .43, 'plastic', rubber)
            box('Foot socket', (across, back, 4.02), (3.55, 3.8, 1.05), .32, 'plastic', black)
            for offset in (-.47, .47):
                wire('Bent corner post', [(across+offset, back, 5), (across+offset, back, 5.6),
                     (across+offset, end*22.6, 7), (across+offset, end*22.6, 14.5)], .155)
        for back in (-19, -13, -7, -1, 5, 11, 17):
            wire('Basket side tie', [(side*14, back, 5.92), (side*16, back, 5.92),
                 (side*16.5, back, 6.13), (side*16.76, back, 6.6), (side*16.76, back, 14.3)])
    for back in (-19, -8, 4, 16):
        wire('Underwire', [(-16.75, back, 5.92), (16.75, back, 5.92)], .15)
    for index in range(16):
        across = (index-7.5)*1.97
        wire('Basket rib', [(across, -22.76, 14.2), (across, -22.76, 6.9), (across, -22.52, 6.4),
             (across, -22, 6.17), (across, 22, 6.17), (across, 22.52, 6.4),
             (across, 22.76, 6.9), (across, 22.76, 14.2)])

    frame('Slide out rim', (30.55, 0, 6.03), 26.9, 45.6, 1.24, .29)
    for side in (-1, 1):
        wire('Telescopic rail', [(11, side*22.35, 5.12), (43.2, side*22.35, 5.12),
             (43.8, side*22, 5.12), (43.8, side*20, 5.12)], .17)
        box('Rail sleeve', (16.9, side*22.35, 5.13), (3.2, .71, .72), .25, 'plastic', rubber)
        wire('Chrome bridge', [(42, side*21.2, .74), (42, side*21.2, 3.86), (41.93, side*21.1, 4.22),
             (41.78, side*20.75, 4.47), (41.78, side*17.6, 4.47), (42, side*17.2, 4.47),
             (43, side*17.2, 4.47), (43.18, side*17.6, 4.47), (43.18, side*20.75, 4.47),
             (43, side*21.1, 4.22), (42.95, side*21.2, 3.86), (42.95, side*21.2, .74)], .184, 'steel', silver)
        box('Bridge shoe', (42.45, side*21.2, .49), (1.79, 1.18, .98), .26, 'plastic', rubber)
        wire('Leg socket', [(41.1, side*19, 4.84), (43.85, side*19, 4.84)], .21)
    for back in (-18, 0, 18):
        wire('Extension brace', [(17.26, back, 5.08), (43.79, back, 5.08)], .16)
    for index in range(14):
        across = 17.95 + 1.94*index
        wire('Extension wire', [(across, -22.6, 5.37), (across, 22.6, 5.37)], .122)

    frame('Plate deck', (0, 12.85, 29.25), 33.6, 19.3, 1.55, .31)
    for side in (-1, 1):
        across = side*16.49
        for back, direction in ((4.8, -1), (21.1, 1)):
            low = back + direction*1.22
            box('Post base', (across, low, 15.8), (.43, 1.15, 4.08), .095)
            box('Post offset', (across, (low+back)/2, 18.34), (.43, 1.15, 1.85), .095,
                rotation=(direction*48, 0, 0))
            box('Tier upright', (across, back, 24.1), (.43, 1.15, 10.9), .095)
            for level, anchor in ((14.44, low), (29.24, back)):
                oval('Bright rivet', (side*16.86, anchor, level), (.23, .56, .56))
        angle = degrees(atan2(7.45, 15.2))
        box('Diagonal brace', (side*16.91, -2.8, 18.13), (.37, hypot(15.2, 7.45), 1.04), .14,
            rotation=(angle, 0, 0))
        for back, level in ((-10.4, 14.4), (4.8, 21.85)):
            oval('Pivot cap', (side*17.08, back, level), (.32, 1.14, 1.14), 'metal', black)
            oval('Pivot pin', (side*17.25, back, level), (.17, .5, .5))
    for back in (4, 9.7, 13, 16.3, 21.8):
        wire('Plate support', [(-16.58, back, 28.55), (16.58, back, 28.55)], .145)
    for index in range(13):
        across = -15.72 + index*2.62
        wire('Plate separator', [(across, 3.43, 29.29), (across, 3.93, 33.54), (across, 4.23, 33.92),
             (across, 6.12, 33.92), (across, 6.45, 33.63), (across, 7.5, 29.06), (across, 7.91, 28.77),
             (across, 17.86, 28.77), (across, 18.27, 29.06), (across, 19.32, 33.63), (across, 19.65, 33.92),
             (across, 21.54, 33.92), (across, 21.84, 33.54), (across, 22.34, 29.29)], .105)

    glazes = ['#1B5689', '#2D73AC', '#0A97BC', '#6AB7D8', '#91C9E2', white, white,
              '#247CB6', '#139AC4', '#67B5D8', '#91C9E2', white]
    for index, glaze in enumerate(glazes):
        radius = 10.16 if index < 7 else 8.35
        center = (-15.14 + index*2.62, 13, 28.7 + radius)
        profile = [(.01, .28), (.4*radius, .28), (.42*radius, 0), (.45*radius, 0), (.47*radius, .28),
                   (.62*radius, .33), (.74*radius, .6), (.91*radius, 1.27), (.99*radius, 1.59),
                   (radius, 1.73), (.99*radius, 1.84), (.96*radius, 1.82), (.76*radius, 1.05),
                   (.67*radius, .78), (.58*radius, .69), (.01, .69)]
        lathe('Dinner plate', center, profile, 'ceramic', glaze, (0, 90, 0))
        if index < 7:
            ring('Gold edging', (center[0]+1.77, 13, center[2]), radius-.055, .054, 'brass', gold, (0, 90, 0))

    def tumbler(across, back, level, height, radius, handled=False, material='glass', color=clear):
        foot = .79*radius
        profile = [(.01, .15), (foot-.45, .15), (foot-.32, .01), (foot-.12, .01), (foot, .17),
                   (foot+.02, .48), (radius, height-.14), (radius-.03, height-.02), (radius-.14, height),
                   (radius-.23, height-.08), (foot-.21, .85), (foot-.44, .67), (.01, .67)]
        lathe('Mug' if handled else 'Hanging glass', (across, back, level+height), profile, material, color, (180, 0, 0))
        if handled:
            wire('Cup handle', [(foot, 0, height-1.7), (foot+1, 0, height-1.65), (foot+1.7, 0, height-1.98),
                 (foot+2.2, 0, height-2.74), (foot+2.41, 0, height*.52), (foot+2.18, 0, 2.93),
                 (foot+1.79, 0, 2.2), (foot+1, 0, 1.86), (radius-.08, 0, 1.9)], .34, material, color,
                 (across, back, level), (0, 0, -16))

    for across in (-12.2, -4.1, 4, 12.1):
        wire('Goblet holder', [(-.9, 3.46, 29.35), (-.9, 2.83, 24), (-.9, 2.26, 23.24), (-.9, -.84, 23.24),
             (-.9, -1.27, 23.66), (-.9, -1.27, 32.62), (-.64, -1.27, 33.07), (.64, -1.27, 33.07),
             (.9, -1.27, 32.62), (.9, -1.27, 23.66), (.9, -.84, 23.24), (.9, 2.26, 23.24),
             (.9, 2.83, 24), (.9, 3.46, 29.35)], .118, position=(across, 0, 0))
        tumbler(across, -1.25, 23.71, 10.16, 3.65)

    def bowl(across, back, level, radius, height, glaze, ribbed=False):
        profile = [(.01, .28), (.39, .28), (.43, .04), (.47, 0), (.5, .06), (.52, .34), (.59, .45),
                   (.71, .71), (.81, 1.19), (.9, 1.89), (.96, 2.68), (.99, 3.46), (1, height-.19),
                   (.99, height), (.95, height), (.94, height-.27), (.92, 3.38), (.88, 2.72), (.82, 2.02),
                   (.73, 1.35), (.63, 1), (.48, .8), (.38, .68), (.01, .68)]
        center = (across, back, level+height)
        lathe('Inverted bowl', center, [(width*radius, depth) for width, depth in profile], 'ceramic', glaze, (180, 0, 0))
        ring('Foot ring', center, radius*.46, .069, 'ceramic', glaze)
        if ribbed:
            for index in range(40):
                angle = index*pi/20
                wire('Fluting', [(radius*width*cos(angle), radius*width*sin(angle), -depth)
                     for width, depth in profile[6:12]], .081, 'ceramic', glaze, center)
        if level > 6:
            lathe('Ivory band', center, [(radius*.998, height-2.15), (radius*1.004, height-2.15),
                  (radius*1.006, height-.82), (radius*.996, height-.82)], 'ceramic', white, (180, 0, 0))
            ring('Porcelain edge', (across, back, level+.08), radius*.98, .087, 'ceramic', white)
        else:
            for offset in (.52, .78, 1.04):
                ring('Glazed ridge', (across, back, level+offset), radius*.994, .045, 'ceramic', glaze)

    for back in (-17.05, -6.35):
        bowl(-10.66, back, 6.28, 5.13, 7.92, '#41A9D6', True)
        bowl(.14, back, 6.28, 4.95, 6.93, '#9BD5EE')
    for back in (-18.72, -11.44, -4.16):
        tumbler(10.74, back, 6.28, 8.45, 3.36, False, 'ceramic', white)
    for across in (-12.72, -6.27, .18):
        lathe('Blue water glass', (across, 2.36, 16.4), [(.01, .16), (1.94, .16), (2.2, 0), (2.53, .1),
              (2.65, .43), (2.56, .63), (2.23, .87), (2.21, 2.08), (2.36, 3.55), (2.93, 6.17),
              (3.06, 8.36), (3.03, 10.12), (2.83, 10.12), (2.82, 8.22), (2.7, 6.2), (2.14, 3.67),
              (1.98, 2.04), (2, .86), (.01, .7)], 'glass', '#68B3DF', (180, 0, 0))

    pot = (-6.47, 13.98, 6.28)
    lathe('Stockpot', pot, [(.01, 0), (6.34, 0), (6.87, .18), (7.23, .63), (7.34, 1.25), (7.34, 10.84),
          (7.63, 11.12), (7.69, 11.32), (7.57, 11.45), (7.13, 11.38), (7.02, 1.34), (6.61, .57),
          (.01, .57)], 'steel', '#BBC4CB')
    lathe('Glass pot lid', pot, [(.01, 12.95), (2.67, 12.85), (5.38, 12.32), (7.15, 11.48), (7.15, 11.78),
          (5.4, 12.67), (2.7, 13.18), (.01, 13.31)], 'glass', clear)
    ring('Pot lid rim', (-6.47, 13.98, 17.78), 7.32, .29, 'steel', silver)
    wire('Lid handle', [(-2.4, 0, 13), (-2.1, 0, 14.3), (-1.72, 0, 14.6), (1.72, 0, 14.6),
         (2.1, 0, 14.3), (2.4, 0, 13)], .22, 'steel', silver, pot)
    for side in (-1, 1):
        wire('Pot handle', [(6.84*side, -2.27, 9.3), (7.63*side, -2.27, 10.6), (9.1*side, -2.27, 10.8),
             (9.46*side, -1.9, 10.8), (9.46*side, 1.9, 10.8), (9.1*side, 2.27, 10.8),
             (7.63*side, 2.27, 10.6), (6.84*side, 2.27, 9.3)], .25, 'steel', silver, pot)
    for level in (6.28, 11.79):
        box('Lunch container', (9.76, 13.97, level+2.36), (11.29, 13.04, 4.72), .94, 'glass', clear)
        frame('Glass rim', (9.76, 13.97, level+4.43), 11.65, 13.41, .44, .38, 'glass', clear)
        box('Container lid', (9.76, 13.97, level+5.09), (11.96, 13.79, .84), .4, 'plastic', aqua)
        frame('Lid gasket', (9.76, 13.97, level+4.85), 12, 13.83, .31, .29, 'plastic', blue)
        box('Snap closure', (15.74, 13.97, level+4.16), (.42, 5.95, 2.09), .18, 'plastic', blue)
        box('Snap closure', (9.76, 7.04, level+4.16), (5.95, .42, 2.09), .18, 'plastic', blue)
        oval('Steam valve', (9.76, 13.97, level+5.53), (3, 3, .58), 'plastic', blue)

    bowl(24.25, -16.54, 5.49, 5.17, 5.65, '#54AFD7')
    bowl(24.25, -5.74, 5.49, 5.17, 5.65, '#439DCB')
    bowl(36.72, -16.54, 5.49, 5.14, 5.65, white)
    for back in (5.21, 15.66):
        tumbler(24.33, back, 5.49, 9.82, 4.17, True, 'ceramic', '#6CB5DD')
    for back in (-5.61, 4.34, 14.31):
        tumbler(35.93, back, 5.49, 9.48, 4.01, True)

    frame('Utensil basket', (-20.39, 2, 13.9), 6.35, 19.28, 9.2, .24)
    box('Utensil base', (-20.39, 2, 9.27), (6.32, 19.22, .3))
    for back in (-1.25, 5.24):
        box('Utensil divider', (-20.39, back, 13.9), (5.96, .21, 9.15))
        wire('Basket clip', [(-17.28, back, 13), (-17.28, back, 15.36), (-16.44, back, 15.36),
             (-16.44, back, 14.31)], .15)
    for index in range(5):
        back = -.08+index*2.45
        lean = -1.2 if index%2 else 1.2
        height = 23.78 + (index%3)*.53
        wire('Spoon handle', [(-20.5, back, 9.4), (-20.5+lean, back, height-.96)], .19, 'steel', silver)
        oval('Spoon bowl', (-20.5+lean, back, height), (2.62, .63, 4.2), rotation=(0, lean*5, -30))
    for side in (-1, 1):
        wire('Shears shaft', [(-20.3, -4.44-side, 9.5), (-20.3, -4.44, 17.62),
             (-20.3, -4.44+side*1.48, 21.18)], .23, 'steel', silver)
        points = [(-20.3, -4.44+side*1.51+1.17*cos(pi*step/22), 23.48+2.54*sin(pi*step/22))
                  for step in range(45)]
        wire('Shears grip', points, .37, 'plastic', '#409FCA')
    return objects
