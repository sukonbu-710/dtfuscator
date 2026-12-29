local M = {}
local settings = { aimbot = true, fov = 120, smooth = 4.5, key = "Q", team = false }
local names = {}
names[1] = "Player_0_名前🔓"
names[2] = "Player_1_名前🔓"
names[3] = "Player_2_名前🔓"
names[4] = "Player_3_名前🔓"
names[5] = "Player_4_名前🔓"
names[6] = "Player_5_名前🔓"
names[7] = "Player_6_名前🔓"
names[8] = "Player_7_名前🔓"
names[9] = "Player_8_名前🔓"
names[10] = "Player_9_名前🔓"
names[11] = "Player_10_名前🔓"
names[12] = "Player_11_名前🔓"
names[13] = "Player_12_名前🔓"
names[14] = "Player_13_名前🔓"
names[15] = "Player_14_名前🔓"
names[16] = "Player_15_名前🔓"
names[17] = "Player_16_名前🔓"
names[18] = "Player_17_名前🔓"
names[19] = "Player_18_名前🔓"
names[20] = "Player_19_名前🔓"
names[21] = "Player_20_名前🔓"
names[22] = "Player_21_名前🔓"
names[23] = "Player_22_名前🔓"
names[24] = "Player_23_名前🔓"
names[25] = "Player_24_名前🔓"
names[26] = "Player_25_名前🔓"
names[27] = "Player_26_名前🔓"
names[28] = "Player_27_名前🔓"
names[29] = "Player_28_名前🔓"
names[30] = "Player_29_名前🔓"
names[31] = "Player_30_名前🔓"
names[32] = "Player_31_名前🔓"
names[33] = "Player_32_名前🔓"
names[34] = "Player_33_名前🔓"
names[35] = "Player_34_名前🔓"
names[36] = "Player_35_名前🔓"
names[37] = "Player_36_名前🔓"
names[38] = "Player_37_名前🔓"
names[39] = "Player_38_名前🔓"
names[40] = "Player_39_名前🔓"
names[41] = "Player_40_名前🔓"
names[42] = "Player_41_名前🔓"
names[43] = "Player_42_名前🔓"
names[44] = "Player_43_名前🔓"
names[45] = "Player_44_名前🔓"
names[46] = "Player_45_名前🔓"
names[47] = "Player_46_名前🔓"
names[48] = "Player_47_名前🔓"
names[49] = "Player_48_名前🔓"
names[50] = "Player_49_名前🔓"
names[51] = "Player_50_名前🔓"
names[52] = "Player_51_名前🔓"
names[53] = "Player_52_名前🔓"
names[54] = "Player_53_名前🔓"
names[55] = "Player_54_名前🔓"
names[56] = "Player_55_名前🔓"
names[57] = "Player_56_名前🔓"
names[58] = "Player_57_名前🔓"
names[59] = "Player_58_名前🔓"
names[60] = "Player_59_名前🔓"
names[61] = "Player_60_名前🔓"
names[62] = "Player_61_名前🔓"
names[63] = "Player_62_名前🔓"
names[64] = "Player_63_名前🔓"
names[65] = "Player_64_名前🔓"
names[66] = "Player_65_名前🔓"
names[67] = "Player_66_名前🔓"
names[68] = "Player_67_名前🔓"
names[69] = "Player_68_名前🔓"
names[70] = "Player_69_名前🔓"
names[71] = "Player_70_名前🔓"
names[72] = "Player_71_名前🔓"
names[73] = "Player_72_名前🔓"
names[74] = "Player_73_名前🔓"
names[75] = "Player_74_名前🔓"
names[76] = "Player_75_名前🔓"
names[77] = "Player_76_名前🔓"
names[78] = "Player_77_名前🔓"
names[79] = "Player_78_名前🔓"
names[80] = "Player_79_名前🔓"
names[81] = "Player_80_名前🔓"
names[82] = "Player_81_名前🔓"
names[83] = "Player_82_名前🔓"
names[84] = "Player_83_名前🔓"
names[85] = "Player_84_名前🔓"
names[86] = "Player_85_名前🔓"
names[87] = "Player_86_名前🔓"
names[88] = "Player_87_名前🔓"
names[89] = "Player_88_名前🔓"
names[90] = "Player_89_名前🔓"
names[91] = "Player_90_名前🔓"
names[92] = "Player_91_名前🔓"
names[93] = "Player_92_名前🔓"
names[94] = "Player_93_名前🔓"
names[95] = "Player_94_名前🔓"
names[96] = "Player_95_名前🔓"
names[97] = "Player_96_名前🔓"
names[98] = "Player_97_名前🔓"
names[99] = "Player_98_名前🔓"
names[100] = "Player_99_名前🔓"
names[101] = "Player_100_名前🔓"
names[102] = "Player_101_名前🔓"
names[103] = "Player_102_名前🔓"
names[104] = "Player_103_名前🔓"
names[105] = "Player_104_名前🔓"
names[106] = "Player_105_名前🔓"
names[107] = "Player_106_名前🔓"
names[108] = "Player_107_名前🔓"
names[109] = "Player_108_名前🔓"
names[110] = "Player_109_名前🔓"
names[111] = "Player_110_名前🔓"
names[112] = "Player_111_名前🔓"
names[113] = "Player_112_名前🔓"
names[114] = "Player_113_名前🔓"
names[115] = "Player_114_名前🔓"
names[116] = "Player_115_名前🔓"
names[117] = "Player_116_名前🔓"
names[118] = "Player_117_名前🔓"
names[119] = "Player_118_名前🔓"
names[120] = "Player_119_名前🔓"
names[121] = "Player_120_名前🔓"
names[122] = "Player_121_名前🔓"
names[123] = "Player_122_名前🔓"
names[124] = "Player_123_名前🔓"
names[125] = "Player_124_名前🔓"
names[126] = "Player_125_名前🔓"
names[127] = "Player_126_名前🔓"
names[128] = "Player_127_名前🔓"
names[129] = "Player_128_名前🔓"
names[130] = "Player_129_名前🔓"
local function clamp(v, a, b) if v < a then return a elseif v > b then return b end return v end
local function lerp(a, b, t) return a + (b - a) * t end
local Vec = {} Vec.__index = Vec
function Vec.new(x, y) return setmetatable({ x = x, y = y }, Vec) end
function Vec:mag() return math.sqrt(self.x * self.x + self.y * self.y) end
function Vec:__add(o) return Vec.new(self.x + o.x, self.y + o.y) end
local total = 0
for i = 1, #names do local v = Vec.new(i % 17, i % 29) total = total + v:mag() end
print("total", string.format("%.4f", total))
local acc = 0
for i = 1, 300 do acc = acc + clamp(lerp(i, i * 2, 0.25), 0, 500) end
print("acc", acc)
local co = coroutine.create(function(a) local s = 0 for i = 1, a do s = s + i coroutine.yield(s) end return s end)
local last
while true do local ok, v = coroutine.resume(co, 50) if not ok then break end last = v if coroutine.status(co) == "dead" then break end end
print("co", last)
print("set", settings.aimbot, settings.fov, settings.smooth, settings.key, settings.team)
local blob = string.rep("データ", 120)
print("blob", #blob, string.sub(blob, 1, 3) == "デ")
local pad0 = "セクション0:" .. string.rep("x", 20) .. 0
print("pad", pad0)
local pad1 = "セクション1:" .. string.rep("x", 21) .. 1
print("pad", pad1)
local pad2 = "セクション2:" .. string.rep("x", 22) .. 2
print("pad", pad2)
local pad3 = "セクション3:" .. string.rep("x", 23) .. 3
print("pad", pad3)
local pad4 = "セクション4:" .. string.rep("x", 24) .. 4
print("pad", pad4)
local pad5 = "セクション5:" .. string.rep("x", 25) .. 5
print("pad", pad5)
local pad6 = "セクション6:" .. string.rep("x", 26) .. 6
print("pad", pad6)
local pad7 = "セクション7:" .. string.rep("x", 27) .. 7
print("pad", pad7)
local pad8 = "セクション8:" .. string.rep("x", 28) .. 8
print("pad", pad8)
local pad9 = "セクション9:" .. string.rep("x", 29) .. 9
print("pad", pad9)
local pad10 = "セクション10:" .. string.rep("x", 30) .. 10
print("pad", pad10)
local pad11 = "セクション11:" .. string.rep("x", 31) .. 11
print("pad", pad11)
local pad12 = "セクション12:" .. string.rep("x", 32) .. 12
print("pad", pad12)
local pad13 = "セクション13:" .. string.rep("x", 33) .. 13
print("pad", pad13)
local pad14 = "セクション14:" .. string.rep("x", 34) .. 14
print("pad", pad14)
local pad15 = "セクション15:" .. string.rep("x", 35) .. 15
print("pad", pad15)
local pad16 = "セクション16:" .. string.rep("x", 36) .. 16
print("pad", pad16)
local pad17 = "セクション17:" .. string.rep("x", 37) .. 17
print("pad", pad17)
local pad18 = "セクション18:" .. string.rep("x", 38) .. 18
print("pad", pad18)
local pad19 = "セクション19:" .. string.rep("x", 39) .. 19
print("pad", pad19)
local pad20 = "セクション20:" .. string.rep("x", 40) .. 20
print("pad", pad20)
local pad21 = "セクション21:" .. string.rep("x", 41) .. 21
print("pad", pad21)
local pad22 = "セクション22:" .. string.rep("x", 42) .. 22
print("pad", pad22)
local pad23 = "セクション23:" .. string.rep("x", 43) .. 23
print("pad", pad23)
local pad24 = "セクション24:" .. string.rep("x", 44) .. 24
print("pad", pad24)
local pad25 = "セクション25:" .. string.rep("x", 45) .. 25
print("pad", pad25)
local pad26 = "セクション26:" .. string.rep("x", 46) .. 26
print("pad", pad26)
local pad27 = "セクション27:" .. string.rep("x", 47) .. 27
print("pad", pad27)
local pad28 = "セクション28:" .. string.rep("x", 48) .. 28
print("pad", pad28)
local pad29 = "セクション29:" .. string.rep("x", 49) .. 29
print("pad", pad29)
local pad30 = "セクション30:" .. string.rep("x", 50) .. 30
print("pad", pad30)
local pad31 = "セクション31:" .. string.rep("x", 51) .. 31
print("pad", pad31)
local pad32 = "セクション32:" .. string.rep("x", 52) .. 32
print("pad", pad32)
local pad33 = "セクション33:" .. string.rep("x", 53) .. 33
print("pad", pad33)
local pad34 = "セクション34:" .. string.rep("x", 54) .. 34
print("pad", pad34)
local pad35 = "セクション35:" .. string.rep("x", 55) .. 35
print("pad", pad35)
local pad36 = "セクション36:" .. string.rep("x", 56) .. 36
print("pad", pad36)
local pad37 = "セクション37:" .. string.rep("x", 57) .. 37
print("pad", pad37)
local pad38 = "セクション38:" .. string.rep("x", 58) .. 38
print("pad", pad38)
local pad39 = "セクション39:" .. string.rep("x", 59) .. 39
print("pad", pad39)
local pad40 = "セクション40:" .. string.rep("x", 20) .. 40
print("pad", pad40)
local pad41 = "セクション41:" .. string.rep("x", 21) .. 41
print("pad", pad41)
local pad42 = "セクション42:" .. string.rep("x", 22) .. 42
print("pad", pad42)
local pad43 = "セクション43:" .. string.rep("x", 23) .. 43
print("pad", pad43)
local pad44 = "セクション44:" .. string.rep("x", 24) .. 44
print("pad", pad44)
local pad45 = "セクション45:" .. string.rep("x", 25) .. 45
print("pad", pad45)
local pad46 = "セクション46:" .. string.rep("x", 26) .. 46
print("pad", pad46)
local pad47 = "セクション47:" .. string.rep("x", 27) .. 47
print("pad", pad47)
local pad48 = "セクション48:" .. string.rep("x", 28) .. 48
print("pad", pad48)
local pad49 = "セクション49:" .. string.rep("x", 29) .. 49
print("pad", pad49)
local pad50 = "セクション50:" .. string.rep("x", 30) .. 50
print("pad", pad50)
local pad51 = "セクション51:" .. string.rep("x", 31) .. 51
print("pad", pad51)
local pad52 = "セクション52:" .. string.rep("x", 32) .. 52
print("pad", pad52)
local pad53 = "セクション53:" .. string.rep("x", 33) .. 53
print("pad", pad53)
local pad54 = "セクション54:" .. string.rep("x", 34) .. 54
print("pad", pad54)
local pad55 = "セクション55:" .. string.rep("x", 35) .. 55
print("pad", pad55)
local pad56 = "セクション56:" .. string.rep("x", 36) .. 56
print("pad", pad56)
local pad57 = "セクション57:" .. string.rep("x", 37) .. 57
print("pad", pad57)
local pad58 = "セクション58:" .. string.rep("x", 38) .. 58
print("pad", pad58)
local pad59 = "セクション59:" .. string.rep("x", 39) .. 59
print("pad", pad59)
local pad60 = "セクション60:" .. string.rep("x", 40) .. 60
print("pad", pad60)
local pad61 = "セクション61:" .. string.rep("x", 41) .. 61
print("pad", pad61)
local pad62 = "セクション62:" .. string.rep("x", 42) .. 62
print("pad", pad62)
local pad63 = "セクション63:" .. string.rep("x", 43) .. 63
print("pad", pad63)
local pad64 = "セクション64:" .. string.rep("x", 44) .. 64
print("pad", pad64)
local pad65 = "セクション65:" .. string.rep("x", 45) .. 65
print("pad", pad65)
local pad66 = "セクション66:" .. string.rep("x", 46) .. 66
print("pad", pad66)
local pad67 = "セクション67:" .. string.rep("x", 47) .. 67
print("pad", pad67)
local pad68 = "セクション68:" .. string.rep("x", 48) .. 68
print("pad", pad68)
local pad69 = "セクション69:" .. string.rep("x", 49) .. 69
print("pad", pad69)
local pad70 = "セクション70:" .. string.rep("x", 50) .. 70
print("pad", pad70)
local pad71 = "セクション71:" .. string.rep("x", 51) .. 71
print("pad", pad71)
local pad72 = "セクション72:" .. string.rep("x", 52) .. 72
print("pad", pad72)
local pad73 = "セクション73:" .. string.rep("x", 53) .. 73
print("pad", pad73)
local pad74 = "セクション74:" .. string.rep("x", 54) .. 74
print("pad", pad74)
local pad75 = "セクション75:" .. string.rep("x", 55) .. 75
print("pad", pad75)
local pad76 = "セクション76:" .. string.rep("x", 56) .. 76
print("pad", pad76)
local pad77 = "セクション77:" .. string.rep("x", 57) .. 77
print("pad", pad77)
local pad78 = "セクション78:" .. string.rep("x", 58) .. 78
print("pad", pad78)
local pad79 = "セクション79:" .. string.rep("x", 59) .. 79
print("pad", pad79)
local pad80 = "セクション80:" .. string.rep("x", 20) .. 80
print("pad", pad80)
local pad81 = "セクション81:" .. string.rep("x", 21) .. 81
print("pad", pad81)
local pad82 = "セクション82:" .. string.rep("x", 22) .. 82
print("pad", pad82)
local pad83 = "セクション83:" .. string.rep("x", 23) .. 83
print("pad", pad83)
local pad84 = "セクション84:" .. string.rep("x", 24) .. 84
print("pad", pad84)
local pad85 = "セクション85:" .. string.rep("x", 25) .. 85
print("pad", pad85)
local pad86 = "セクション86:" .. string.rep("x", 26) .. 86
print("pad", pad86)
local pad87 = "セクション87:" .. string.rep("x", 27) .. 87
print("pad", pad87)
local pad88 = "セクション88:" .. string.rep("x", 28) .. 88
print("pad", pad88)
local pad89 = "セクション89:" .. string.rep("x", 29) .. 89
print("pad", pad89)
local pad90 = "セクション90:" .. string.rep("x", 30) .. 90
print("pad", pad90)
local pad91 = "セクション91:" .. string.rep("x", 31) .. 91
print("pad", pad91)
local pad92 = "セクション92:" .. string.rep("x", 32) .. 92
print("pad", pad92)
local pad93 = "セクション93:" .. string.rep("x", 33) .. 93
print("pad", pad93)
local pad94 = "セクション94:" .. string.rep("x", 34) .. 94
print("pad", pad94)
local pad95 = "セクション95:" .. string.rep("x", 35) .. 95
print("pad", pad95)
local pad96 = "セクション96:" .. string.rep("x", 36) .. 96
print("pad", pad96)
local pad97 = "セクション97:" .. string.rep("x", 37) .. 97
print("pad", pad97)
local pad98 = "セクション98:" .. string.rep("x", 38) .. 98
print("pad", pad98)
local pad99 = "セクション99:" .. string.rep("x", 39) .. 99
print("pad", pad99)
local pad100 = "セクション100:" .. string.rep("x", 40) .. 100
print("pad", pad100)
local pad101 = "セクション101:" .. string.rep("x", 41) .. 101
print("pad", pad101)
local pad102 = "セクション102:" .. string.rep("x", 42) .. 102
print("pad", pad102)
local pad103 = "セクション103:" .. string.rep("x", 43) .. 103
print("pad", pad103)
local pad104 = "セクション104:" .. string.rep("x", 44) .. 104
print("pad", pad104)
local pad105 = "セクション105:" .. string.rep("x", 45) .. 105
print("pad", pad105)
local pad106 = "セクション106:" .. string.rep("x", 46) .. 106
print("pad", pad106)
local pad107 = "セクション107:" .. string.rep("x", 47) .. 107
print("pad", pad107)
local pad108 = "セクション108:" .. string.rep("x", 48) .. 108
print("pad", pad108)
local pad109 = "セクション109:" .. string.rep("x", 49) .. 109
print("pad", pad109)
local pad110 = "セクション110:" .. string.rep("x", 50) .. 110
print("pad", pad110)
local pad111 = "セクション111:" .. string.rep("x", 51) .. 111
print("pad", pad111)
local pad112 = "セクション112:" .. string.rep("x", 52) .. 112
print("pad", pad112)
local pad113 = "セクション113:" .. string.rep("x", 53) .. 113
print("pad", pad113)
local pad114 = "セクション114:" .. string.rep("x", 54) .. 114
print("pad", pad114)
local pad115 = "セクション115:" .. string.rep("x", 55) .. 115
print("pad", pad115)
local pad116 = "セクション116:" .. string.rep("x", 56) .. 116
print("pad", pad116)
local pad117 = "セクション117:" .. string.rep("x", 57) .. 117
print("pad", pad117)
local pad118 = "セクション118:" .. string.rep("x", 58) .. 118
print("pad", pad118)
local pad119 = "セクション119:" .. string.rep("x", 59) .. 119
print("pad", pad119)
local pad120 = "セクション120:" .. string.rep("x", 20) .. 120
print("pad", pad120)
local pad121 = "セクション121:" .. string.rep("x", 21) .. 121
print("pad", pad121)
local pad122 = "セクション122:" .. string.rep("x", 22) .. 122
print("pad", pad122)
local pad123 = "セクション123:" .. string.rep("x", 23) .. 123
print("pad", pad123)
local pad124 = "セクション124:" .. string.rep("x", 24) .. 124
print("pad", pad124)
local pad125 = "セクション125:" .. string.rep("x", 25) .. 125
print("pad", pad125)
local pad126 = "セクション126:" .. string.rep("x", 26) .. 126
print("pad", pad126)
local pad127 = "セクション127:" .. string.rep("x", 27) .. 127
print("pad", pad127)
local pad128 = "セクション128:" .. string.rep("x", 28) .. 128
print("pad", pad128)
local pad129 = "セクション129:" .. string.rep("x", 29) .. 129
print("pad", pad129)
local pad130 = "セクション130:" .. string.rep("x", 30) .. 130
print("pad", pad130)
local pad131 = "セクション131:" .. string.rep("x", 31) .. 131
print("pad", pad131)
local pad132 = "セクション132:" .. string.rep("x", 32) .. 132
print("pad", pad132)
local pad133 = "セクション133:" .. string.rep("x", 33) .. 133
print("pad", pad133)
local pad134 = "セクション134:" .. string.rep("x", 34) .. 134
print("pad", pad134)
local pad135 = "セクション135:" .. string.rep("x", 35) .. 135
print("pad", pad135)
local pad136 = "セクション136:" .. string.rep("x", 36) .. 136
print("pad", pad136)
local pad137 = "セクション137:" .. string.rep("x", 37) .. 137
print("pad", pad137)
local pad138 = "セクション138:" .. string.rep("x", 38) .. 138
print("pad", pad138)
local pad139 = "セクション139:" .. string.rep("x", 39) .. 139
print("pad", pad139)
local pad140 = "セクション140:" .. string.rep("x", 40) .. 140
print("pad", pad140)
local pad141 = "セクション141:" .. string.rep("x", 41) .. 141
print("pad", pad141)
local pad142 = "セクション142:" .. string.rep("x", 42) .. 142
print("pad", pad142)
local pad143 = "セクション143:" .. string.rep("x", 43) .. 143
print("pad", pad143)
local pad144 = "セクション144:" .. string.rep("x", 44) .. 144
print("pad", pad144)
local pad145 = "セクション145:" .. string.rep("x", 45) .. 145
print("pad", pad145)
local pad146 = "セクション146:" .. string.rep("x", 46) .. 146
print("pad", pad146)
local pad147 = "セクション147:" .. string.rep("x", 47) .. 147
print("pad", pad147)
local pad148 = "セクション148:" .. string.rep("x", 48) .. 148
print("pad", pad148)
local pad149 = "セクション149:" .. string.rep("x", 49) .. 149
print("pad", pad149)
local pad150 = "セクション150:" .. string.rep("x", 50) .. 150
print("pad", pad150)
local pad151 = "セクション151:" .. string.rep("x", 51) .. 151
print("pad", pad151)
local pad152 = "セクション152:" .. string.rep("x", 52) .. 152
print("pad", pad152)
local pad153 = "セクション153:" .. string.rep("x", 53) .. 153
print("pad", pad153)
local pad154 = "セクション154:" .. string.rep("x", 54) .. 154
print("pad", pad154)
local pad155 = "セクション155:" .. string.rep("x", 55) .. 155
print("pad", pad155)
local pad156 = "セクション156:" .. string.rep("x", 56) .. 156
print("pad", pad156)
local pad157 = "セクション157:" .. string.rep("x", 57) .. 157
print("pad", pad157)
local pad158 = "セクション158:" .. string.rep("x", 58) .. 158
print("pad", pad158)
local pad159 = "セクション159:" .. string.rep("x", 59) .. 159
print("pad", pad159)
local pad160 = "セクション160:" .. string.rep("x", 20) .. 160
print("pad", pad160)
local pad161 = "セクション161:" .. string.rep("x", 21) .. 161
print("pad", pad161)
local pad162 = "セクション162:" .. string.rep("x", 22) .. 162
print("pad", pad162)
local pad163 = "セクション163:" .. string.rep("x", 23) .. 163
print("pad", pad163)
local pad164 = "セクション164:" .. string.rep("x", 24) .. 164
print("pad", pad164)
local pad165 = "セクション165:" .. string.rep("x", 25) .. 165
print("pad", pad165)
local pad166 = "セクション166:" .. string.rep("x", 26) .. 166
print("pad", pad166)
local pad167 = "セクション167:" .. string.rep("x", 27) .. 167
print("pad", pad167)
local pad168 = "セクション168:" .. string.rep("x", 28) .. 168
print("pad", pad168)
local pad169 = "セクション169:" .. string.rep("x", 29) .. 169
print("pad", pad169)
local pad170 = "セクション170:" .. string.rep("x", 30) .. 170
print("pad", pad170)
local pad171 = "セクション171:" .. string.rep("x", 31) .. 171
print("pad", pad171)
local pad172 = "セクション172:" .. string.rep("x", 32) .. 172
print("pad", pad172)
local pad173 = "セクション173:" .. string.rep("x", 33) .. 173
print("pad", pad173)
local pad174 = "セクション174:" .. string.rep("x", 34) .. 174
print("pad", pad174)
local pad175 = "セクション175:" .. string.rep("x", 35) .. 175
print("pad", pad175)
local pad176 = "セクション176:" .. string.rep("x", 36) .. 176
print("pad", pad176)
local pad177 = "セクション177:" .. string.rep("x", 37) .. 177
print("pad", pad177)
