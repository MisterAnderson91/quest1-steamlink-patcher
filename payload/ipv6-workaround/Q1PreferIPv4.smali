# SPDX-License-Identifier: MIT
# Copyright (c) 2026 MisterAnderson91
#
# Workaround for Steam Link 2.0.25 never reaching the PC over Wi-Fi when
# Steam hands it an IPv6 address next to the IPv4 one (error 450).
#
# sArgs is "~"-separated: the PC's addresses (";"-separated), a port, ...
# fix() removes an IPv6 address only if
#  - it belongs to the headset's Wi-Fi (its %zone is wlan0; an address with
#    no zone that isn't link-local can only be reached over Wi-Fi too), and
#  - the list has an IPv4 address on the Wi-Fi's own network, and
#  - the PC doesn't report that IPv4 port as closed.
# Addresses on the USB cable are never touched. On any doubt or error the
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

# Is this IPv4 address on the same network as the Wi-Fi interface?
.method static onWifi(Ljava/net/NetworkInterface;Ljava/lang/String;)Z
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

# Is this an IPv6 address that goes over the Wi-Fi interface?
.method static isWifiV6(Ljava/net/NetworkInterface;Ljava/lang/String;)Z
    .locals 3

    const-string v0, ":"

    invoke-virtual {p1, v0}, Ljava/lang/String;->contains(Ljava/lang/CharSequence;)Z

    move-result v0

    if-eqz v0, :no

    const-string v0, "%"

    invoke-virtual {p1, v0}, Ljava/lang/String;->lastIndexOf(Ljava/lang/String;)I

    move-result v0

    if-ltz v0, :no_zone

    add-int/lit8 v0, v0, 0x1

    invoke-virtual {p1, v0}, Ljava/lang/String;->substring(I)Ljava/lang/String;

    move-result-object v0

    invoke-virtual {p0}, Ljava/net/NetworkInterface;->getName()Ljava/lang/String;

    move-result-object v1

    invoke-virtual {v1, v0}, Ljava/lang/String;->equals(Ljava/lang/Object;)Z

    move-result v1

    if-nez v1, :yes

    invoke-virtual {p0}, Ljava/net/NetworkInterface;->getIndex()I

    move-result v1

    invoke-static {v1}, Ljava/lang/String;->valueOf(I)Ljava/lang/String;

    move-result-object v1

    invoke-virtual {v1, v0}, Ljava/lang/String;->equals(Ljava/lang/Object;)Z

    move-result v0

    return v0

    # No zone: link-local could be any interface, so leave it alone.
    :no_zone
    invoke-virtual {p1}, Ljava/lang/String;->toLowerCase()Ljava/lang/String;

    move-result-object v0

    const-string v1, "fe"

    invoke-virtual {v0, v1}, Ljava/lang/String;->startsWith(Ljava/lang/String;)Z

    move-result v0

    if-nez v0, :no

    :yes
    const/4 v0, 0x1

    return v0

    :no
    const/4 v0, 0x0

    return v0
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

.method public static fix(Ljava/lang/String;)Ljava/lang/String;
    .locals 11

    :try_start
    const-string v0, "~"

    const/4 v1, -0x1

    invoke-virtual {p0, v0, v1}, Ljava/lang/String;->split(Ljava/lang/String;I)[Ljava/lang/String;

    move-result-object v0

    array-length v1, v0

    const/4 v2, 0x2

    if-lt v1, v2, :unchanged

    const-string v1, "wlan0"

    invoke-static {v1}, Ljava/net/NetworkInterface;->getByName(Ljava/lang/String;)Ljava/net/NetworkInterface;

    move-result-object v1

    if-eqz v1, :unchanged

    const/4 v2, 0x0

    aget-object v3, v0, v2

    const-string v4, ";"

    invoke-virtual {v3, v4}, Ljava/lang/String;->split(Ljava/lang/String;)[Ljava/lang/String;

    move-result-object v5

    array-length v6, v5

    # v7 = the PC's IPv4 address on the Wi-Fi network, v8 = kept addresses,
    # v9 = how many were dropped
    const/4 v7, 0x0

    const/4 v9, 0x0

    new-instance v8, Ljava/lang/StringBuilder;

    invoke-direct {v8}, Ljava/lang/StringBuilder;-><init>()V

    :next
    if-ge v2, v6, :checked

    aget-object v3, v5, v2

    add-int/lit8 v2, v2, 0x1

    invoke-static {v1, v3}, Lcom/valvesoftware/steamlink/Q1PreferIPv4;->isWifiV6(Ljava/net/NetworkInterface;Ljava/lang/String;)Z

    move-result v10

    if-eqz v10, :keep

    add-int/lit8 v9, v9, 0x1

    goto :next

    :keep
    invoke-virtual {v8}, Ljava/lang/StringBuilder;->length()I

    move-result v10

    if-eqz v10, :first

    invoke-virtual {v8, v4}, Ljava/lang/StringBuilder;->append(Ljava/lang/String;)Ljava/lang/StringBuilder;

    :first
    invoke-virtual {v8, v3}, Ljava/lang/StringBuilder;->append(Ljava/lang/String;)Ljava/lang/StringBuilder;

    if-nez v7, :next

    invoke-static {v1, v3}, Lcom/valvesoftware/steamlink/Q1PreferIPv4;->onWifi(Ljava/net/NetworkInterface;Ljava/lang/String;)Z

    move-result v10

    if-eqz v10, :next

    move-object v7, v3

    goto :next

    :checked
    if-eqz v9, :nothing

    if-eqz v7, :no_ipv4

    const/4 v2, 0x1

    aget-object v3, v0, v2

    invoke-static {v3}, Ljava/lang/Integer;->parseInt(Ljava/lang/String;)I

    move-result v3

    invoke-static {v7, v3}, Lcom/valvesoftware/steamlink/Q1PreferIPv4;->refused(Ljava/lang/String;I)Z

    move-result v3

    if-nez v3, :closed

    const-string v3, "~"

    invoke-virtual {p0, v3}, Ljava/lang/String;->indexOf(Ljava/lang/String;)I

    move-result v3

    invoke-virtual {p0, v3}, Ljava/lang/String;->substring(I)Ljava/lang/String;

    move-result-object v3

    invoke-virtual {v8, v3}, Ljava/lang/StringBuilder;->append(Ljava/lang/String;)Ljava/lang/StringBuilder;

    const-string v3, "PreferIPv4: removed the PC's IPv6 address on Wi-Fi, using IPv4"

    invoke-static {v3}, Lcom/valvesoftware/steamlink/Q1PreferIPv4;->log(Ljava/lang/String;)V

    invoke-virtual {v8}, Ljava/lang/StringBuilder;->toString()Ljava/lang/String;

    move-result-object v0

    return-object v0

    :nothing
    const-string v3, "PreferIPv4: no IPv6 address on Wi-Fi, nothing to do"

    goto :say

    :no_ipv4
    const-string v3, "PreferIPv4: no IPv4 address on the Wi-Fi network, left as is"

    goto :say

    :closed
    const-string v3, "PreferIPv4: the PC's IPv4 port is closed, left as is"

    :say
    invoke-static {v3}, Lcom/valvesoftware/steamlink/Q1PreferIPv4;->log(Ljava/lang/String;)V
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
