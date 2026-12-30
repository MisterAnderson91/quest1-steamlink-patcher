# SPDX-License-Identifier: MIT
# Copyright (c) 2026 MisterAnderson91
#
# Workaround for Steam Link 2.0.25 never reaching the PC when Steam hands
# it an IPv6 address next to IPv4 ones: it only tries the IPv6 one, and
# SteamVR isn't listening there (error 450).
#
# sArgs is "~"-separated: the PC's addresses (";"-separated), a port, ...
# fix() removes an IPv6 address only if
#  - the list also has an IPv4 address on the same connection (Wi-Fi or
#    the USB cable), and
#  - the PC doesn't report that IPv4 port as closed.
# So a connection that only has IPv6 keeps it. On any doubt or error the
# arguments are returned unchanged.
.class public Lcom/valvesoftware/steamlink/Q1PreferIPv4;
.super Ljava/lang/Object;
.source "Q1PreferIPv4.java"


.method static log(Ljava/lang/String;)V
    .locals 1

    const-string v0, "SteamLinkQ1"

    invoke-static {v0, p0}, Landroid/util/Log;->i(Ljava/lang/String;Ljava/lang/String;)I

    return-void
.end method

# Is this IPv4 address on this interface's own network?
.method static onNetwork(Ljava/net/NetworkInterface;Ljava/lang/String;)Z
    .locals 7

    const-string v0, "[0-9.]+"

    invoke-virtual {p1, v0}, Ljava/lang/String;->matches(Ljava/lang/String;)Z

    move-result v0

    if-eqz v0, :no

    invoke-static {p1}, Ljava/net/InetAddress;->getByName(Ljava/lang/String;)Ljava/net/InetAddress;

    move-result-object v0

    invoke-virtual {v0}, Ljava/net/InetAddress;->getAddress()[B

    move-result-object v0

    const/4 v6, 0x1

    new-instance v1, Ljava/math/BigInteger;

    invoke-direct {v1, v6, v0}, Ljava/math/BigInteger;-><init>(I[B)V

    invoke-virtual {p0}, Ljava/net/NetworkInterface;->getInterfaceAddresses()Ljava/util/List;

    move-result-object v0

    invoke-interface {v0}, Ljava/util/List;->iterator()Ljava/util/Iterator;

    move-result-object v0

    :next
    invoke-interface {v0}, Ljava/util/Iterator;->hasNext()Z

    move-result v2

    if-eqz v2, :no

    invoke-interface {v0}, Ljava/util/Iterator;->next()Ljava/lang/Object;

    move-result-object v2

    check-cast v2, Ljava/net/InterfaceAddress;

    invoke-virtual {v2}, Ljava/net/InterfaceAddress;->getAddress()Ljava/net/InetAddress;

    move-result-object v3

    instance-of v4, v3, Ljava/net/Inet4Address;

    if-eqz v4, :next

    invoke-virtual {v3}, Ljava/net/InetAddress;->getAddress()[B

    move-result-object v3

    new-instance v4, Ljava/math/BigInteger;

    invoke-direct {v4, v6, v3}, Ljava/math/BigInteger;-><init>(I[B)V

    invoke-virtual {v2}, Ljava/net/InterfaceAddress;->getNetworkPrefixLength()S

    move-result v2

    rsub-int/lit8 v2, v2, 0x20

    invoke-virtual {v4, v2}, Ljava/math/BigInteger;->shiftRight(I)Ljava/math/BigInteger;

    move-result-object v4

    invoke-virtual {v1, v2}, Ljava/math/BigInteger;->shiftRight(I)Ljava/math/BigInteger;

    move-result-object v5

    invoke-virtual {v4, v5}, Ljava/math/BigInteger;->equals(Ljava/lang/Object;)Z

    move-result v2

    if-eqz v2, :next

    return v6

    :no
    const/4 v0, 0x0

    return v0
.end method

# The headset's interface an IPv6 address belongs to, from its %zone (a name
# or a number). With no zone, only Wi-Fi can reach it, unless it's
# link-local (could be any interface: null). Null for anything not IPv6.
.method static interfaceOf(Ljava/lang/String;)Ljava/net/NetworkInterface;
    .locals 2

    const-string v0, ":"

    invoke-virtual {p0, v0}, Ljava/lang/String;->contains(Ljava/lang/CharSequence;)Z

    move-result v0

    if-eqz v0, :unknown

    const-string v0, "%"

    invoke-virtual {p0, v0}, Ljava/lang/String;->lastIndexOf(Ljava/lang/String;)I

    move-result v0

    if-ltz v0, :no_zone

    add-int/lit8 v0, v0, 0x1

    invoke-virtual {p0, v0}, Ljava/lang/String;->substring(I)Ljava/lang/String;

    move-result-object v0

    const-string v1, "[0-9]+"

    invoke-virtual {v0, v1}, Ljava/lang/String;->matches(Ljava/lang/String;)Z

    move-result v1

    if-eqz v1, :by_name

    invoke-static {v0}, Ljava/lang/Integer;->parseInt(Ljava/lang/String;)I

    move-result v0

    invoke-static {v0}, Ljava/net/NetworkInterface;->getByIndex(I)Ljava/net/NetworkInterface;

    move-result-object v0

    return-object v0

    :no_zone
    invoke-virtual {p0}, Ljava/lang/String;->toLowerCase()Ljava/lang/String;

    move-result-object v0

    const-string v1, "fe"

    invoke-virtual {v0, v1}, Ljava/lang/String;->startsWith(Ljava/lang/String;)Z

    move-result v0

    if-nez v0, :unknown

    const-string v0, "wlan0"

    :by_name
    invoke-static {v0}, Ljava/net/NetworkInterface;->getByName(Ljava/lang/String;)Ljava/net/NetworkInterface;

    move-result-object v0

    return-object v0

    :unknown
    const/4 v0, 0x0

    return-object v0
.end method

# Does the PC say this UDP port is closed? Silence (open, or a firewall)
# and any reply count as "no".
.method static refused(Ljava/lang/String;I)Z
    .locals 6

    const/4 v0, 0x0

    new-instance v1, Ljava/net/DatagramSocket;

    invoke-direct {v1}, Ljava/net/DatagramSocket;-><init>()V

    :try_start
    invoke-static {p0}, Ljava/net/InetAddress;->getByName(Ljava/lang/String;)Ljava/net/InetAddress;

    move-result-object v2

    invoke-virtual {v1, v2, p1}, Ljava/net/DatagramSocket;->connect(Ljava/net/InetAddress;I)V

    const/16 v2, 0x190

    invoke-virtual {v1, v2}, Ljava/net/DatagramSocket;->setSoTimeout(I)V

    const/4 v2, 0x1

    new-array v3, v2, [B

    new-instance v4, Ljava/net/DatagramPacket;

    invoke-direct {v4, v3, v2}, Ljava/net/DatagramPacket;-><init>([BI)V

    invoke-virtual {v1, v4}, Ljava/net/DatagramSocket;->send(Ljava/net/DatagramPacket;)V

    new-instance v5, Ljava/net/DatagramPacket;

    invoke-direct {v5, v3, v2}, Ljava/net/DatagramPacket;-><init>([BI)V

    invoke-virtual {v1, v5}, Ljava/net/DatagramSocket;->receive(Ljava/net/DatagramPacket;)V
    :try_end
    .catch Ljava/net/PortUnreachableException; {:try_start .. :try_end} :closed
    .catch Ljava/lang/Exception; {:try_start .. :try_end} :done

    goto :finish

    :closed
    move-exception v2

    const/4 v0, 0x1

    goto :finish

    :done
    move-exception v2

    :finish
    invoke-virtual {v1}, Ljava/net/DatagramSocket;->close()V

    return v0
.end method

# Can this address be dropped in favour of an IPv4 one in the list?
.method static hasIPv4Instead(Ljava/lang/String;[Ljava/lang/String;I)Z
    .locals 6

    const/4 v0, 0x0

    invoke-static {p0}, Lcom/valvesoftware/steamlink/Q1PreferIPv4;->interfaceOf(Ljava/lang/String;)Ljava/net/NetworkInterface;

    move-result-object v1

    if-eqz v1, :no

    array-length v2, p1

    const/4 v3, 0x0

    :next
    if-ge v3, v2, :no

    aget-object v4, p1, v3

    add-int/lit8 v3, v3, 0x1

    invoke-static {v1, v4}, Lcom/valvesoftware/steamlink/Q1PreferIPv4;->onNetwork(Ljava/net/NetworkInterface;Ljava/lang/String;)Z

    move-result v5

    if-eqz v5, :next

    invoke-static {v4, p2}, Lcom/valvesoftware/steamlink/Q1PreferIPv4;->refused(Ljava/lang/String;I)Z

    move-result v5

    if-nez v5, :closed

    const-string v2, "PreferIPv4: using the PC's IPv4 address instead of its IPv6 one on "

    const/4 v0, 0x1

    goto :say

    :closed
    const-string v2, "PreferIPv4: the PC's IPv4 port is closed, keeping its IPv6 address on "

    :say
    invoke-virtual {v1}, Ljava/net/NetworkInterface;->getName()Ljava/lang/String;

    move-result-object v3

    invoke-virtual {v2, v3}, Ljava/lang/String;->concat(Ljava/lang/String;)Ljava/lang/String;

    move-result-object v2

    invoke-static {v2}, Lcom/valvesoftware/steamlink/Q1PreferIPv4;->log(Ljava/lang/String;)V

    :no
    return v0
.end method

.method public static fix(Ljava/lang/String;)Ljava/lang/String;
    .locals 10

    :try_start
    const-string v0, "~"

    const/4 v1, -0x1

    invoke-virtual {p0, v0, v1}, Ljava/lang/String;->split(Ljava/lang/String;I)[Ljava/lang/String;

    move-result-object v1

    array-length v2, v1

    const/4 v3, 0x2

    if-lt v2, v3, :unchanged

    const/4 v2, 0x1

    aget-object v2, v1, v2

    invoke-static {v2}, Ljava/lang/Integer;->parseInt(Ljava/lang/String;)I

    move-result v2

    const/4 v3, 0x0

    aget-object v1, v1, v3

    const-string v4, ";"

    invoke-virtual {v1, v4}, Ljava/lang/String;->split(Ljava/lang/String;)[Ljava/lang/String;

    move-result-object v1

    array-length v5, v1

    # v1 = addresses, v2 = port, v3 = index, v6 = kept addresses
    new-instance v6, Ljava/lang/StringBuilder;

    invoke-direct {v6}, Ljava/lang/StringBuilder;-><init>()V

    :next
    if-ge v3, v5, :finish

    aget-object v7, v1, v3

    add-int/lit8 v3, v3, 0x1

    invoke-static {v7, v1, v2}, Lcom/valvesoftware/steamlink/Q1PreferIPv4;->hasIPv4Instead(Ljava/lang/String;[Ljava/lang/String;I)Z

    move-result v8

    if-nez v8, :next

    invoke-virtual {v6}, Ljava/lang/StringBuilder;->length()I

    move-result v8

    if-eqz v8, :first

    invoke-virtual {v6, v4}, Ljava/lang/StringBuilder;->append(Ljava/lang/String;)Ljava/lang/StringBuilder;

    :first
    invoke-virtual {v6, v7}, Ljava/lang/StringBuilder;->append(Ljava/lang/String;)Ljava/lang/StringBuilder;

    goto :next

    :finish
    invoke-virtual {p0, v0}, Ljava/lang/String;->indexOf(Ljava/lang/String;)I

    move-result v0

    invoke-virtual {p0, v0}, Ljava/lang/String;->substring(I)Ljava/lang/String;

    move-result-object v0

    invoke-virtual {v6, v0}, Ljava/lang/StringBuilder;->append(Ljava/lang/String;)Ljava/lang/StringBuilder;

    invoke-virtual {v6}, Ljava/lang/StringBuilder;->toString()Ljava/lang/String;

    move-result-object v0

    return-object v0
    :try_end
    .catch Ljava/lang/Exception; {:try_start .. :try_end} :failed

    :unchanged
    return-object p0

    :failed
    move-exception v0

    invoke-virtual {v0}, Ljava/lang/Object;->getClass()Ljava/lang/Class;

    move-result-object v0

    invoke-virtual {v0}, Ljava/lang/Class;->getName()Ljava/lang/String;

    move-result-object v0

    const-string v1, "PreferIPv4: left as is after "

    invoke-virtual {v1, v0}, Ljava/lang/String;->concat(Ljava/lang/String;)Ljava/lang/String;

    move-result-object v0

    invoke-static {v0}, Lcom/valvesoftware/steamlink/Q1PreferIPv4;->log(Ljava/lang/String;)V

    return-object p0
.end method
