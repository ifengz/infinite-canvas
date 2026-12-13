from math import cos, pi, sin


def kitchen():
    objects = []
    stone, steel, porcelain = '#E6E2DB', '#CCD0D1', '#F5F2EB'
    copper, brass, walnut = '#C47D58', '#BA8E4C', '#8B5434'

    def add(name, material, color, position, shape, **details):
        objects.append(dict(name=name, material=material, color=color, position=position, shape=shape, **details))

    def box(name, material, color, position, size, bevel=0, tilt=0):
        add(name, material, color, position, 'box', size=size, bevel=bevel, rotation=[tilt, 0, 0])

    def turn(name, material, color, position, profile):
        add(name, material, color, position, 'lathe', profile=profile)

    def pipe(name, material, color, position, radius, points):
        add(name, material, color, position, 'tube', radius=radius, points=points)

    for name, left, right, front, back in [('left', -160, 23, -36, 40), ('right', 65, 160, -36, 40),
                                           ('front', 23, 65, -36, -18), ('back', 23, 65, 18, 40)]:
        box('Quartz ' + name, 'stone', stone, [(left + right) / 2, (front + back) / 2, -1.5],
            [right - left, back - front, 3])
    box('Bullnose', 'stone', stone, [0, -36.48, -1.5], [320, 1, 3], .21)
    box('Cabinet recess', 'wood', '#59483C', [0, 4, -55], [320, 71, 64])
    for index in range(7):
        box(f'Sage cabinet {index}', 'plastic', '#A5B3AC', [44 * (index - 3), -32.5, -44.6], [43.7, 2, 83], .14)

    box('Basin bottom', 'steel', steel, [44, 0, -22], [43, 37, .6], .22)
    for side in [-1, 1]:
        box(f'Basin end {side}', 'steel', steel, [44 + side * 21.25, 0, -12.4], [.5, 37, 19])
        box(f'Basin wall {side}', 'steel', steel, [44, side * 18.25, -12.4], [42, .5, 19])
        box(f'Flange end {side}', 'steel', steel, [44 + side * 20.8, 0, -3.12], [1, 36.6, .25], .1)
        box(f'Flange lip {side}', 'steel', steel, [44, side * 17.8, -3.12], [41.2, 1, .25], .1)
        pipe(f'Basin radius {side}', 'steel', steel, [44, 18 * side, -21.7], .73, [[-21, 0, 0], [21, 0, 0]])
        for end in [-1, 1]:
            pipe(f'Basin corner {side} {end}', 'steel', steel, [44 + 21 * end, 18 * side, -21.7], .87,
                 [[0, 0, 0], [0, 0, 18.6]])
    turn('Drain flange', 'metal', steel, [51, 1, -21.71],
         [[0, 0], [5.5, 0], [5.4, .15], [4.5, .24], [4, .22], [3.7, .07], [0, .07]])
    for index in range(12):
        angle = index * pi / 6
        add(f'Strainer slit {index}', 'metal', '#32363A', [51 + 2.6 * cos(angle), 1 + 2.6 * sin(angle), -21.63],
            'sphere', size=[1.55, .52, .04], rotation=[0, 0, 30 * index])

    turn('Mixer body', 'steel', steel, [50, 24, 0],
         [[0, 0], [3.6, 0], [3.6, .48], [3.45, .7], [2.6, .88], [2.45, 1.1], [2.45, 11.8],
          [2.35, 12], [2, 12.1], [2, 12.4], [2.25, 12.5], [2.25, 13.5], [1.45, 14], [0, 14]])
    bend = [[0, 10 * (cos(pi * step / 36) - 1), 22 + 10 * sin(pi * step / 36)] for step in range(37)]
    pipe('Gooseneck', 'steel', steel, [50, 24, 0], 1.38, [[0, 0, 13], *bend, [0, -20, 19]])
    turn('Aerator sleeve', 'steel', steel, [50, 4, 17],
         [[0, 0], [1.4, 0], [1.45, .2], [1.45, .6], [1.62, .7], [1.62, 2.7], [1.42, 2.9], [0, 2.9]])
    pipe('Mixer axle', 'steel', steel, [50, 24, 8], 1.84, [[0, 0, 0], [4.1, 0, 0]])
    box('Lever', 'steel', steel, [54.1, 23.1, 12.5], [1.3, 2.1, 11], .54, 11)

    box('Lime plaster', 'wall', '#D8D3C8', [0, 41, 64], [320, 2, 128])
    shades = ['#E9E6DF', '#EEEDE6', '#EAEAE2', '#E4E5DD', '#F0EEE9']
    for row in range(2):
        for col in range(14):
            box(f'Glazed backsplash {row} {col}', 'ceramic', shades[(col * 3 + row) % 5],
                [20 * (col - 7) + 10 * row, 39.6, 4.5 + row * 9], [19.87, .93, 8.86], .12)
    box('Daylight', 'light', '#E4F1FA', [-12, 39, 70], [140, .35, 100])
    box('Painted sill', 'wood', porcelain, [-12, 36.7, 19], [148, 7, 2.1], .19)
    for index, center in enumerate([-82, -12, 58]):
        box(f'Sash {index}', 'wood', porcelain, [center, 37.6, 70], [3.8, 2.5, 100], .15)
    for index in range(22):
        box(f'Venetian slat {index}', 'plastic', '#F5F4EF', [-12, 33.9, 29 + index * 3.8], [140, 5, .18], .07, 28)
    box('Blind rail', 'wood', '#ECEAE6', [-12, 34, 27.1], [140, 4.2, 1.2], .18)
    for center in [-73, 49]:
        pipe(f'Lift cord {center}', 'plastic', '#D9D5CA', [center, 31.55, 27], .075, [[0, 0, 0], [0, 0, 85]])

    box('Masala tray', 'wood', walnut, [-42, 27, .68], [32, 12, 1.36], .4)
    for index, (spice, hue, level) in enumerate([('Jeera', '#97633C', 6.3), ('Haldi', '#E8A332', 8), ('Mirch', '#AC402A', 5)]):
        base = [-52 + index * 10, 27, 1.36]
        turn(spice + ' jar', 'glass', '#F6F9F6', base,
             [[0, 0], [3.4, 0], [3.9, .3], [4, .7], [4, 8.5], [3.8, 9], [3.36, 9.4], [3.36, 10.4],
              [3.15, 10.4], [3.15, 9.3], [3.78, 8.5], [3.78, .8], [3.5, .54], [0, .54]])
        turn(spice, 'wall', hue, base, [[0, .55], [3.5, .55], [3.76, .8], [3.76, level], [2, level + .2], [0, level + .1]])
        turn(spice + ' lid', 'brass', brass, base,
             [[0, 9.7], [3.6, 9.7], [3.75, 9.85], [3.75, 10.8], [3.62, 11], [1, 11], [.6, 11.4], [.9, 11.8], [.7, 12], [0, 12]])

    turn('Copper lota', 'metal', copper, [-39, 10, 0],
         [[0, 0], [4.5, 0], [5, .4], [5, .8], [4.7, 1], [5.8, 1.8], [6.7, 3], [7.2, 4.5], [7.3, 6],
          [7, 7.8], [6.2, 9.2], [4.8, 10.6], [4.25, 11.5], [4.2, 12.4], [4.8, 13.3], [5.6, 13.6],
          [5.6, 13.9], [5.4, 14], [4.4, 13.5], [4, 12.5], [4, 11.5], [5.6, 9], [6.5, 7.2], [6.5, 5], [0, 1]])
    for height, radius in [(11.6, 4.24), (12.25, 4.2), (13.88, 5.55)]:
        pipe(f'Brass trim {height}', 'brass', brass, [-39, 10, height], .09,
             [[radius * cos(pi * step / 32), radius * sin(pi * step / 32), 0] for step in range(65)])

    turn('Tulsi planter', 'ceramic', '#8BACA3', [-63, 15, 0],
         [[0, 0], [4.5, 0], [4.8, .4], [6.6, 10], [7, 10.4], [7, 11.7], [6.8, 12], [6.2, 12], [6, 10.9], [0, 10.9]])
    turn('Potting soil', 'wall', '#443228', [-63, 15, 10.9], [[0, 0], [6, 0], [5, .25], [0, .4]])
    greens = ['#5A8537', '#82A953', '#43743A', '#68953A']
    for index in range(7):
        angle = index * 2.4
        reach = 1 + index * 1.15
        height = 17 - index * 1.4
        tip = [reach * cos(angle), reach * sin(angle), height]
        pipe(f'Tulsi stem {index}', 'wood', '#618743', [-63, 15, 11], .095,
             [[0, 0, 0], [tip[0] * .6, tip[1] * .6, height * .43], tip])
        for pair in range(3):
            scale = 1 - .18 * pair
            for sign in [-1, 1]:
                axis = angle + pair * pi / 2
                center = [-63 + scale * tip[0] + sign * 2 * cos(axis), 15 + scale * tip[1] + sign * 2 * sin(axis),
                          11 + scale * height + .65]
                add(f'Tulsi leaf {index} {pair} {sign}', 'wall', greens[(index + pair + sign) % 4], center,
                    'sphere', size=[4.65, 2.2, .18], rotation=[12 * sign, -18 * sign, axis * 180 / pi % 360])
    return objects
